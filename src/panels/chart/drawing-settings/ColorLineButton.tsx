// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 ColorThicknessPicker（color-with-thickness-select）改写，取自 28b5ede（2026-10-22）。
// 颜色加线宽加线型的格子：方块加当前线的预览，点开同一个弹层，里面是色块、不透明度、粗细、线型（ColorPanel 本来就有后两节）。
// onLineStyle 不给就没有「线型」一节（折线、没有线型的工具）。

import type { LineStyle } from '@katanaview/chart'
import { ColorPopover } from '../ColorPopover'
import { swatchStyle } from './ColorButton'

export function ColorLineButton({
  color,
  width,
  lineStyle,
  onColor,
  onWidth,
  onLineStyle,
  label,
}: {
  color: string
  width: number
  lineStyle?: LineStyle
  onColor: (color: string) => void
  onWidth: (width: number) => void
  onLineStyle?: (style: LineStyle) => void
  label: string
}) {
  return (
    <ColorPopover
      value={color}
      onChange={onColor}
      label={label}
      className="kc-ds-ct"
      thickness={width}
      onThickness={onWidth}
      lineStyle={lineStyle}
      onLineStyle={onLineStyle}
    >
      <span className="kc-ds-swatch-fill" style={swatchStyle(color)} />
      <span
        className="kc-ds-ct-line"
        style={{
          borderTopWidth: Math.min(Math.max(width, 1), 8),
          borderTopStyle: lineStyle === 'dashed' ? 'dashed' : lineStyle === 'dotted' ? 'dotted' : 'solid',
          borderTopColor: color,
        }}
      />
    </ColorPopover>
  )
}
