// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/style-tab.tsx、style-sections.tsx 的 BackgroundColorRow 改写，取自 28b5ede（2026-10-22）。
// 图形的「背景」一行：勾加颜色格；颜色格的不透明度就是 100 − 透明度（颜色面板里改不透明度，存的是 transparency）。

import type { DrawingStyle } from '@katanaview/chart'
import { useLingui } from '@lingui/react/macro'
import { CheckRow } from './CheckRow'
import { ColorButton } from './ColorButton'
import { backgroundWithOpacity, splitOpacity } from './color-opacity'

export function BackgroundRow({
  style,
  patchStyle,
  fallbackColor,
}: {
  style: DrawingStyle
  patchStyle: (patch: Partial<DrawingStyle>) => void
  fallbackColor?: string
}) {
  const { t } = useLingui()
  return (
    <CheckRow checked={!!style.fillBackground} onChange={(on) => patchStyle({ fillBackground: on })} label={t`背景`}>
      <ColorButton
        label={t`背景颜色`}
        color={backgroundWithOpacity(style.backgroundColor ?? fallbackColor ?? style.color, style.transparency ?? 50)}
        onColor={(color) => {
          const { hex, transparency } = splitOpacity(color)
          patchStyle({ backgroundColor: hex, transparency })
        }}
      />
    </CheckRow>
  )
}
