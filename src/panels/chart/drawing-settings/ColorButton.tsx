// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/settings/controls.tsx 的 DialogColorButton 改写，取自 28b5ede（2026-10-22）。
// 颜色格：一个小方块，点开 #1054 的颜色弹层（ColorPopover）；颜色不一致（mixed）时画对角分成红绿的占位。

import type { CSSProperties } from 'react'
import { ColorPopover } from '../ColorPopover'

export const swatchStyle = (color: string, mixed?: boolean): CSSProperties =>
  mixed
    ? { background: 'linear-gradient(to top right, var(--pnl-down) 50%, var(--pnl-up) 50%)' }
    : ({ '--swatch-color': color } as CSSProperties)

export function ColorButton({
  color,
  onColor,
  label,
  mixed,
}: {
  color: string
  onColor: (color: string) => void
  label: string
  mixed?: boolean
}) {
  return (
    <ColorPopover value={mixed ? '' : color} onChange={onColor} label={label} className="kc-ds-swatch">
      <span className="kc-ds-swatch-fill" style={swatchStyle(color, mixed)} />
    </ColorPopover>
  )
}
