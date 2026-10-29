// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 rangeExtend、rangeStats、rangeLabel、rangeBorder 几段改写，取自 28b5ede（2026-10-22）。
// 价格区间 / 日期区间 / 日期与价格区间的样式行：延长（两项多选，价格区间左右，日期区间上下）、信息下的统计（按工具分三组，出厂全开）、
// 标签（颜色加字号）加标签背景（勾加颜色）、边框（勾加颜色线宽，日期与价格区间）。

import type { DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { Dropdown } from './Dropdown'
import { FONT_SIZES, sizeOptions } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { StatsSelect } from './StatsSelect'

export type RangeRow = 'rangeExtend' | 'rangeStats' | 'rangeLabel' | 'rangeBorder'

export function RangeStyleRows({ row }: { row: RangeRow }) {
  const { t } = useLingui()
  const { drawing, kind, patchStyle } = useSettings()
  const style = drawing.style
  const flag = (key: string) => style[key as keyof DrawingStyle]
  if (row === 'rangeExtend') {
    const fields: [string, string][] =
      kind === 'date-range'
        ? [
            ['extendTop', t`向上延长`],
            ['extendBottom', t`向下延长`],
          ]
        : [
            ['extendLeft', t`向左延长`],
            ['extendRight', t`向右延长`],
          ]
    return (
      <SettingsRow label={t`延长`}>
        <StatsSelect
          label={t`延长`}
          fields={fields}
          emptyLabel={t`不延长`}
          isOn={(key) => !!flag(key)}
          onToggle={(key, on) => patchStyle({ [key]: on } as Partial<DrawingStyle>)}
        />
      </SettingsRow>
    )
  }
  if (row === 'rangeStats') {
    const price: [string, string][] = [
      ['showPriceRange', t`价格范围`],
      ['showPercentPriceRange', t`百分比变化`],
      ['showPipsPriceRange', t`点数变化`],
    ]
    const date: [string, string][] = [
      ['showBarsRange', t`K 线数`],
      ['showDateTimeRange', t`日期/时间范围`],
      ['showVolume', t`成交量`],
    ]
    const fields = kind === 'price-range' ? price : kind === 'date-range' ? date : [...price, ...date]
    return (
      <>
        <div className="k-label kc-ds-section">{t`信息`}</div>
        <SettingsRow label={t`统计`}>
          <StatsSelect
            label={t`统计`}
            fields={fields}
            emptyLabel={t`隐藏`}
            isOn={(key) => flag(key) !== false}
            onToggle={(key, on) => patchStyle({ [key]: on } as Partial<DrawingStyle>)}
          />
        </SettingsRow>
      </>
    )
  }
  if (row === 'rangeLabel') {
    const sizeText = String(style.fontSize ?? 12)
    return (
      <>
        <SettingsRow label={t`标签`}>
          <ColorButton
            label={t`标签文字颜色`}
            color={style.textColor ?? '#ffffff'}
            onColor={(textColor) => patchStyle({ textColor })}
          />
          <Dropdown
            label={t`标签字号`}
            width={80}
            value={sizeText}
            options={sizeOptions(FONT_SIZES, sizeText)}
            onChange={(size) => patchStyle({ fontSize: Number(size) })}
          />
        </SettingsRow>
        <CheckRow
          checked={style.fillLabelBackground !== false}
          onChange={(fillLabelBackground) => patchStyle({ fillLabelBackground })}
          label={t`标签背景`}
        >
          <ColorButton
            label={t`标签背景颜色`}
            color={style.labelBackgroundColor ?? '#2e2e2e'}
            onColor={(labelBackgroundColor) => patchStyle({ labelBackgroundColor })}
          />
        </CheckRow>
      </>
    )
  }
  return (
    <CheckRow checked={!!style.drawBorder} onChange={(drawBorder) => patchStyle({ drawBorder })} label={t`边框`}>
      <ColorLineButton
        label={t`边框的线`}
        color={style.borderColor ?? style.color}
        width={style.borderWidth ?? 1}
        onColor={(borderColor) => patchStyle({ borderColor })}
        onWidth={(borderWidth) => patchStyle({ borderWidth })}
      />
    </CheckRow>
  )
}
