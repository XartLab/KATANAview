// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { useLingui } from '@lingui/react/macro'
import { DecimalField } from '@katana-ui/react/quant'
import { dec, type InstrumentSpec } from '@katanaview/ledger'
import { Button } from '../../ui/Button'
import { Checkbox } from '../../ui/Checkbox'
import { Select } from '../../ui/Select'
import {
  distanceOf,
  fromPercent,
  MAX_LEVELS,
  percentage,
  priceFrom,
  projectedExit,
  type ExitUnit,
  type LevelDraft,
  type planLevels,
} from './position-levels'

const EXIT_UNITS: readonly ExitUnit[] = ['price', 'ticks', 'percent']

// 照 ATAS X 的 SL/TP 窗口 Multi-level 页（2026-12-29 看官方帮助的界面图）：数量按绝对值或百分比，每档的止损、止盈各自勾选，单位可选。

export function ProtectionLevels({
  rows,
  unit,
  onUnit,
  onChange,
  spec,
  last,
  average,
  rate,
  plan,
  disabled,
}: {
  rows: LevelDraft[]
  unit: ExitUnit
  onUnit: (next: ExitUnit) => void
  onChange: (next: LevelDraft[]) => void
  spec: InstrumentSpec
  last: string | null
  average: string | null
  rate: string
  plan: ReturnType<typeof planLevels>
  disabled: boolean
}) {
  const { t } = useLingui()
  const [percent, setPercent] = useState(false)
  const held = plan.change.positionQty
  const long = dec(held).gt(0)
  const patch = (index: number, change: Partial<LevelDraft>) =>
    onChange(rows.map((r, i) => (i === index ? { ...r, ...change } : r)))
  const add = () =>
    onChange([
      ...rows,
      { qty: dec(plan.remaining).gt(0) ? plan.remaining : '', takeProfit: '', stopLoss: rows.at(-1)?.stopLoss ?? '' },
    ])
  return (
    <>
      <div className="kc-lt-row">
        <span className="kc-pb-plan-sub">
          {t`最新价`} {last ?? '—'} · {t`合计`} {plan.used} ({percentage(plan.used, held)}%) · {t`剩余`}{' '}
          {plan.remaining}
        </span>
        <Select
          label={t`数量方式`}
          value={percent ? 'percent' : 'qty'}
          options={[
            ['qty', t`按数量`],
            ['percent', t`按比例`],
          ]}
          disabled={disabled}
          onValue={(next) => setPercent(next === 'percent')}
        />
        <Select
          label={t`止盈止损的单位`}
          value={unit}
          options={EXIT_UNITS.map((id) => [id, { price: t`价格`, ticks: t`跳`, percent: '%' }[id]] as const)}
          disabled={disabled}
          disabledOptions={average ? undefined : new Set(['ticks', 'percent'])}
          onValue={(next) => onUnit(EXIT_UNITS.find((id) => id === next) ?? 'price')}
        />
      </div>
      {rows.map((row, index) => {
        const n = index + 1
        const label = t`第${n}档`
        const pnl = (price: string) => projectedExit(row, price, held, average, spec, rate)
        const priceField = (key: 'takeProfit' | 'stopLoss', name: string) => {
          const on = row.text?.[key] !== undefined || row[key] !== ''
          const put = (text: string | undefined) =>
            patch(index, {
              text: { ...row.text, [key]: text },
              [key]: text ? priceFrom(key, text, unit, average, long, spec.tickSize) : '',
            })
          return (
            <div className="kc-pb-plan-item" style={{ flex: 1, minWidth: 0 }}>
              <Checkbox checked={on} disabled={disabled} onChange={(next) => put(next ? '' : undefined)}>
                {name}
              </Checkbox>
              <DecimalField
                label={label + name}
                disabled={disabled || !on}
                step={unit === 'price' ? spec.tickSize : unit === 'ticks' ? '1' : '0.1'}
                base={unit === 'price' ? last : '0'}
                value={row.text?.[key] ?? distanceOf(key, row[key], unit, average, long, spec.tickSize)}
                onValueChange={put}
              />
              <span className="kc-pb-plan-sub">
                {unit !== 'price' && row[key] ? `${row[key]} · ` : ''}
                {pnl(row[key])}
              </span>
            </div>
          )
        }
        return (
          <div key={index} role="group" aria-label={label} className="kc-lt-row">
            <div className="kc-pb-plan-item" style={{ flex: 1, minWidth: 0 }}>
              <span className="kc-pb-plan-sub">
                {label} · {percent ? t`比例` : t`数量`}
              </span>
              <DecimalField
                label={percent ? t`第${n}档比例` : t`第${n}档数量`}
                disabled={disabled}
                step={percent ? '1' : spec.qtyStep}
                unit={percent ? '%' : undefined}
                value={percent ? (row.percent ?? percentage(row.qty, held)) : row.qty}
                onValueChange={(value) =>
                  patch(
                    index,
                    percent
                      ? { percent: value, qty: fromPercent(value, held, spec.qtyStep) }
                      : { qty: value, percent: undefined },
                  )
                }
              />
              <span className="kc-pb-plan-sub">
                {percent ? t`数量 ${row.qty || '—'}` : `${percentage(row.qty, held) || '—'}%`}
              </span>
            </div>
            {priceField('stopLoss', t({ message: '止损', context: '止盈止损腿' }))}
            {priceField('takeProfit', t`止盈`)}
            <Button
              size="sm"
              aria-label={t`删除第${n}档`}
              disabled={disabled || rows.length === 1}
              onClick={() => onChange(rows.filter((_, i) => i !== index))}
            >{t`删除`}</Button>
          </div>
        )
      })}
      <div className="kc-lt-row">
        <Button size="sm" disabled={disabled || rows.length >= MAX_LEVELS} onClick={add}>{t`添加档位`}</Button>
        <span className="kc-pb-plan-sub">
          {t`最多 4 档，同档止盈止损二选一成交。`} {rate === '0' ? t`预估盈亏不含手续费。` : t`预估盈亏含开平手续费。`}
        </span>
      </div>
      {!plan.error && dec(plan.remaining).gt(0) && (
        <p role="status" className="kc-pb-plan-sub">{t`确认后，剩余 ${plan.remaining} 不受止盈止损保护。`}</p>
      )}
      {plan.error && (
        <p role="status" className="kc-pb-plan-sub">
          {plan.error}
        </p>
      )}
    </>
  )
}
