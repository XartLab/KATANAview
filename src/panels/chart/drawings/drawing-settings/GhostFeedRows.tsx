// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx 的 ghostFeed 一段改写，取自 28b5ede（2026-10-22）。
// 幽灵行情（Ghost feed）样式页：蜡烛（涨、跌颜色）、边框（勾加涨跌边框色）、影线（勾加颜色）、透明度（出厂 50）。

import { GHOST_CANDLE_DEFAULTS, type GhostCandleStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { SettingsRow } from './SettingsRow'
import { useSettings } from './settings-context'
import { TransparencyControl } from './TransparencyControl'

export function GhostFeedRows() {
  const { t } = useLingui()
  const { drawing, patchStyle } = useSettings()
  const style = drawing.style
  const candle = style.ghostCandle ?? GHOST_CANDLE_DEFAULTS
  const patch = (change: Partial<GhostCandleStyle>) => patchStyle({ ghostCandle: { ...candle, ...change } })
  return (
    <>
      <SettingsRow label={t`蜡烛`}>
        <ColorButton label={t`上涨蜡烛的颜色`} color={candle.upColor} onColor={(upColor) => patch({ upColor })} />
        <ColorButton label={t`下跌蜡烛的颜色`} color={candle.downColor} onColor={(downColor) => patch({ downColor })} />
      </SettingsRow>
      <CheckRow checked={candle.drawBorder} onChange={(drawBorder) => patch({ drawBorder })} label={t`边框`}>
        <ColorButton
          label={t`上涨边框的颜色`}
          color={candle.borderUpColor}
          onColor={(borderUpColor) => patch({ borderUpColor })}
        />
        <ColorButton
          label={t`下跌边框的颜色`}
          color={candle.borderDownColor}
          onColor={(borderDownColor) => patch({ borderDownColor })}
        />
      </CheckRow>
      <CheckRow checked={candle.drawWick} onChange={(drawWick) => patch({ drawWick })} label={t`影线`}>
        <ColorButton label={t`影线的颜色`} color={candle.wickColor} onColor={(wickColor) => patch({ wickColor })} />
      </CheckRow>
      <SettingsRow label={t`透明度`}>
        <TransparencyControl
          label={t`透明度`}
          value={style.transparency ?? 50}
          onChange={(transparency) => patchStyle({ transparency })}
        />
      </SettingsRow>
    </>
  )
}
