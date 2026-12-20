// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/inputs-tab.tsx 改写，取自 28b5ede（2026-10-22）。
// 输入页（带指标式输入的工具）：回归趋势的上下偏差与价格来源；多空仓位的账户规模、手数、风险（% 或货币）、入场价、杠杆、止盈止损档（跳数与价格）、数量精度；
// 锚定 VWAP 的带宽算法、各带倍数、价格来源；成交量分布（VolumeProfileInputRows）；幽灵行情的平均高低跳数与波动。
// 照抄：账户规模、手数、风险等的夹取范围；风险单位切换时按账户规模换算（2 位小数）；止盈止损价四舍五入到最小跳动并至少离入场价一跳。

import {
  levelFromPrice,
  POSITION_DEFAULTS,
  positionLevels,
  positionRiskSize,
  VWAP_BAND_DEFAULTS,
  type Drawing,
  type LevelDef,
} from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { DecimalInput } from './DecimalInput'
import { Dropdown } from './Dropdown'
import { POSITION_KINDS, PRICE_SOURCE_LABELS, QTY_PRECISION_OPTIONS, VWAP_SOURCES } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { useLabel } from './settings-labels'
import { VolumeProfileInputRows } from './VolumeProfileInputRows'

export function InputsTab() {
  const { t } = useLingui()
  const label = useLabel()
  const { drawing, kind, patchStyle, onUpdate, coords, pip, priceDigits, moneyUnit } = useSettings()
  const st = drawing.style
  const sources = VWAP_SOURCES.map((source) => [source, label(PRICE_SOURCE_LABELS[source])] as const)
  const side: 1 | -1 = drawing.kind === 'long-position' ? 1 : -1
  const levels = positionLevels(drawing, pip)
  const money = moneyUnit || t`现金`
  const setRiskMode = (mode: 'percents' | 'money') => {
    if ((st.riskDisplayMode ?? 'percents') === mode) return
    const account = st.accountSize ?? POSITION_DEFAULTS.accountSize
    const round2 = (v: number) => Number.parseFloat(v.toFixed(2))
    if (mode === 'money')
      patchStyle({
        riskDisplayMode: mode,
        riskAmount: round2((account / 100) * (st.riskPercent ?? POSITION_DEFAULTS.risk)),
      })
    else
      patchStyle({
        riskDisplayMode: mode,
        riskPercent: account > 0 ? round2((positionRiskSize(st) / account) * 100) : 0,
      })
  }
  const setEntry = (price: number) => {
    const [p0, p1] = drawing.points
    if (p0 && p1)
      onUpdate({
        ...drawing,
        points: [
          { ...p0, price },
          { ...p1, price },
        ],
      } as Drawing)
  }
  return (
    <>
      {kind === 'regression-trend' && (
        <>
          <SettingsRow label={t`上偏差`}>
            <DecimalInput
              label={t`上偏差`}
              width={84}
              value={st.upperDeviation ?? 2}
              onCommit={(upperDeviation) => patchStyle({ upperDeviation })}
            />
          </SettingsRow>
          <SettingsRow label={t`下偏差`}>
            <DecimalInput
              label={t`下偏差`}
              width={84}
              value={st.lowerDeviation ?? -2}
              onCommit={(lowerDeviation) => patchStyle({ lowerDeviation })}
            />
          </SettingsRow>
          <CheckRow
            checked={st.useUpperDeviation !== false}
            onChange={(useUpperDeviation) => patchStyle({ useUpperDeviation })}
            label={t`使用上偏差`}
          />
          <CheckRow
            checked={st.useLowerDeviation !== false}
            onChange={(useLowerDeviation) => patchStyle({ useLowerDeviation })}
            label={t`使用下偏差`}
          />
          <SettingsRow label={t`价格来源`}>
            <Dropdown
              label={t`价格来源`}
              width={160}
              value={st.regressionSource ?? 'close'}
              options={sources}
              onChange={(source) => {
                const found = VWAP_SOURCES.find((x) => x === source)
                if (found) patchStyle({ regressionSource: found })
              }}
            />
          </SettingsRow>
        </>
      )}
      {POSITION_KINDS.has(kind) && (
        <>
          <SettingsRow label={t`账户规模`}>
            <DecimalInput
              label={t`账户规模`}
              value={st.accountSize ?? POSITION_DEFAULTS.accountSize}
              onCommit={(v) => patchStyle({ accountSize: Math.min(1e9, Math.max(1e-9, v)) })}
            />
          </SettingsRow>
          <SettingsRow label={t`手数`}>
            <DecimalInput
              label={t`手数`}
              value={st.lotSize ?? POSITION_DEFAULTS.lotSize}
              onCommit={(v) => patchStyle({ lotSize: Math.min(1e8, Math.max(1e-9, v)) })}
            />
          </SettingsRow>
          {/* 风险：数加单位（% 或货币）；百分比最多 100，金额不超过账户规模。 */}
          <SettingsRow label={t`风险`}>
            {st.riskDisplayMode === 'money' ? (
              <DecimalInput
                label={t`风险金额`}
                value={positionRiskSize(st)}
                onCommit={(v) =>
                  patchStyle({
                    riskAmount: Math.min(st.accountSize ?? POSITION_DEFAULTS.accountSize, Math.max(1e-9, v)),
                  })
                }
              />
            ) : (
              <DecimalInput
                label={t`风险百分比`}
                digits={2}
                value={st.riskPercent ?? POSITION_DEFAULTS.risk}
                onCommit={(v) => patchStyle({ riskPercent: Math.min(100, Math.max(1e-9, v)) })}
              />
            )}
            <Dropdown
              label={t`风险单位`}
              width={96}
              value={st.riskDisplayMode === 'money' ? money : '%'}
              options={['%', money]}
              onChange={(unit) => setRiskMode(unit === '%' ? 'percents' : 'money')}
            />
          </SettingsRow>
          <SettingsRow label={t`入场价`}>
            <DecimalInput
              label={t`入场价`}
              digits={priceDigits}
              value={drawing.points[0]?.price ?? 0}
              onCommit={setEntry}
            />
          </SettingsRow>
          <SettingsRow label={t`杠杆`}>
            <DecimalInput
              label={t`杠杆`}
              digits={1}
              value={st.leverage ?? POSITION_DEFAULTS.leverage}
              onCommit={(v) => patchStyle({ leverage: Math.min(10000, Math.max(1, v)) })}
            />
          </SettingsRow>
          {/* 止盈、止损档：离入场价几跳和对应的价格；输入的价格取整到最小跳动，并至少离入场价一跳。 */}
          {(['profit', 'stop'] as const).map((leg) => {
            const level = leg === 'profit' ? levels.profit : levels.stop
            const setLevel = (value: number) =>
              patchStyle(leg === 'profit' ? { profitLevel: value } : { stopLevel: value })
            const legSign = leg === 'profit' ? side : -side
            return (
              <div key={leg} className="kc-ds-group">
                <div className="k-label kc-ds-section">{leg === 'profit' ? t`止盈档` : t`止损档`}</div>
                <SettingsRow label={t`跳数`}>
                  <DecimalInput
                    label={leg === 'profit' ? t`止盈跳数` : t`止损跳数`}
                    value={Math.round(level / pip)}
                    onCommit={(v) => setLevel(Math.min(1e9, Math.max(0, Math.round(v))) * pip)}
                  />
                </SettingsRow>
                <SettingsRow label={t`价格`}>
                  <DecimalInput
                    label={leg === 'profit' ? t`止盈价格` : t`止损价格`}
                    digits={priceDigits}
                    value={(drawing.points[0]?.price ?? 0) + legSign * level}
                    onCommit={(v) => {
                      const entry = drawing.points[0]?.price
                      if (entry != null) setLevel(levelFromPrice(v, entry, pip, side, leg))
                    }}
                  />
                </SettingsRow>
              </div>
            )
          })}
          <SettingsRow label={t`数量精度`}>
            <Dropdown
              label={t`数量精度`}
              width={140}
              value={st.qtyPrecision ?? 'default'}
              options={QTY_PRECISION_OPTIONS.map((option) => {
                const decimals = /^(\d+) decimals$/.exec(option.label)
                return [option.value, decimals ? t`${decimals[1]} 位小数` : label(option.label)] as const
              })}
              onChange={(qtyPrecision) => patchStyle({ qtyPrecision })}
            />
          </SettingsRow>
        </>
      )}
      {kind === 'anchored-vwap' && (
        <>
          <div className="k-label kc-ds-section">{t`带宽设置`}</div>
          <SettingsRow label={t`带宽算法`}>
            <Dropdown
              label={t`带宽算法`}
              width={160}
              value={st.vwapBandsMode === 'percent' ? 'Percentage' : 'Standard Deviation'}
              options={[
                ['Standard Deviation', label('Standard Deviation')],
                ['Percentage', label('Percentage')],
              ]}
              onChange={(mode) => patchStyle({ vwapBandsMode: mode === 'Percentage' ? 'percent' : 'stdev' })}
            />
            <span className="kc-ds-hint">{t`选「百分比」时，倍数 1 就是 1%。`}</span>
          </SettingsRow>
          {(st.levels ?? VWAP_BAND_DEFAULTS).map((level, i, all) => {
            const patchBand = (change: Partial<LevelDef>) =>
              patchStyle({ levels: all.map((item, index) => (index === i ? { ...item, ...change } : { ...item })) })
            return (
              <CheckRow
                key={i}
                checked={level.visible}
                onChange={(visible) => patchBand({ visible })}
                label={t`带宽倍数 #${i + 1}`}
              >
                <DecimalInput
                  label={t`带宽倍数 #${i + 1}`}
                  width={84}
                  value={level.coeff}
                  onCommit={(coeff) => patchBand({ coeff })}
                />
              </CheckRow>
            )
          })}
          <SettingsRow label={t`价格来源`}>
            <Dropdown
              label={t`价格来源`}
              width={160}
              value={st.vwapSource ?? 'hlc3'}
              options={sources}
              onChange={(source) => {
                const found = VWAP_SOURCES.find((x) => x === source)
                if (found) patchStyle({ vwapSource: found })
              }}
            />
          </SettingsRow>
        </>
      )}
      {(kind === 'fixed-range-volume-profile' || kind === 'anchored-volume-profile') && <VolumeProfileInputRows />}
      {kind === 'ghost-feed' && (
        <>
          <SettingsRow label={t`平均高低（跳数）`}>
            <DecimalInput
              label={t`平均高低跳数`}
              digits={0}
              value={Math.round((drawing.ghost?.amplitude ?? 0) / (coords?.pipSize() ?? 0.01))}
              onCommit={(value) => {
                const ticks = Math.round(value)
                if (ticks < 1 || ticks > 50000 || !drawing.ghost) return
                onUpdate({
                  ...drawing,
                  ghost: { ...drawing.ghost, amplitude: ticks * (coords?.pipSize() ?? 0.01) },
                } as Drawing)
              }}
            />
          </SettingsRow>
          <SettingsRow label={t`波动`}>
            <DecimalInput
              label={t`波动`}
              digits={0}
              value={st.variance ?? 50}
              onCommit={(value) => {
                const v = Math.round(value)
                if (v >= 1 && v <= 100) patchStyle({ variance: v })
              }}
            />
          </SettingsRow>
        </>
      )}
    </>
  )
}
