// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 position 一段改写，取自 28b5ede（2026-10-22）。
// 多头 / 空头仓位样式页：线（颜色加线宽）、止损色、止盈色（颜色格的不透明度就是 100 − 对应的透明度）、文字（颜色加字号）、价格标签；
// 「信息」下：统计（13 项多选）、紧凑统计模式、始终显示统计。

import { POSITION_STATS, positionStatOn, type DrawingStyle, type PositionStatKey } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { ColorLineButton } from './ColorLineButton'
import { Dropdown } from './Dropdown'
import { FONT_SIZES, sizeOptions } from './kind-config'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { useLabel } from './settings-labels'
import { StatsSelect } from './StatsSelect'

export function PositionStyleRows() {
  const { t } = useLingui()
  const label = useLabel()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const legs = [
    [t`止损色`, 'stopColor', 'stopTransparency', '#f23645'],
    [t`止盈色`, 'targetColor', 'targetTransparency', '#089981'],
  ] as const
  const sizeText = String(style.fontSize ?? 12)
  return (
    <>
      <SettingsRow label={t`线`}>
        <ColorLineButton
          label={t`线`}
          color={style.color}
          width={style.width}
          onColor={(color) => patchStyle({ color })}
          onWidth={(width) => patchStyle({ width })}
        />
      </SettingsRow>
      {legs.map(([title, colorKey, transparencyKey, fallback]) => (
        <SettingsRow key={colorKey} label={title}>
          <ColorButton
            label={title}
            color={backgroundWithOpacity(style[colorKey] ?? fallback, style[transparencyKey] ?? 80)}
            onColor={(color) => {
              const { hex, transparency } = splitOpacity(color)
              patchStyle({ [colorKey]: hex, [transparencyKey]: transparency } as Partial<DrawingStyle>)
            }}
          />
        </SettingsRow>
      ))}
      <SettingsRow label={t`文字`}>
        <ColorButton
          label={t`文字颜色`}
          color={style.textColor ?? '#ffffff'}
          onColor={(textColor) => patchStyle({ textColor })}
        />
        <Dropdown
          label={t`文字字号`}
          width={80}
          value={sizeText}
          options={sizeOptions(FONT_SIZES, sizeText)}
          onChange={(size) => patchStyle({ fontSize: Number(size) })}
        />
      </SettingsRow>
      <CheckRow
        checked={style.showPriceLabels !== false}
        onChange={(showPriceLabels) => patchStyle({ showPriceLabels })}
        label={t`价格标签`}
      />
      <div className="k-label kc-ds-section">{t`信息`}</div>
      <SettingsRow label={t`统计`}>
        <StatsSelect
          label={t`统计`}
          emptyLabel={t`隐藏`}
          fields={POSITION_STATS.map(([key, english]) => [key, label(english)] as const)}
          isOn={(key) => positionStatOn(style, key as PositionStatKey)}
          onToggle={(key, on) => patchStyle({ positionStats: { ...style.positionStats, [key]: on } })}
        />
      </SettingsRow>
      <CheckRow
        checked={!!style.compactStats}
        onChange={(compactStats) => patchStyle({ compactStats })}
        label={t`紧凑统计模式`}
      />
      <CheckRow
        checked={!!style.showStats}
        onChange={(showStats) => patchStyle({ showStats })}
        label={t`始终显示统计`}
      />
    </>
  )
}
