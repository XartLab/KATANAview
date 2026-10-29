// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/DrawingStylePopovers.tsx，取自 28b5ede（2026-10-22）。
// 改写（ColorPopover）：颜色弹层，触发件由调用方给（编辑条的颜色按钮、T5 设置窗的颜色格），点了色块就关。
// 设置窗的「颜色 + 粗细 + 线型」那种格子（OpenTrader 的 color-with-thickness-select）也走它：给了 onThickness、onLineStyle，面板多出这两节，选了就关。

import { Popover } from '@base-ui/react/popover'
import type { LineStyle } from '@katanaview/chart'
import { useState, type ReactNode } from 'react'
import { ColorPanel } from './ColorPanel'

export function ColorPopover({
  value,
  onChange,
  label,
  className,
  thickness,
  onThickness,
  lineStyle,
  onLineStyle,
  children,
}: {
  /** 现在的颜色；颜色不一致时给空串。 */
  value: string
  onChange: (color: string) => void
  /** 触发件的名字，也是弹层的名字。 */
  label: string
  className?: string
  /** 面板加「粗细」「线型」两节（设置窗用）；选了就关。 */
  thickness?: number
  onThickness?: (width: number) => void
  lineStyle?: LineStyle
  onLineStyle?: (style: LineStyle) => void
  /** 触发件里画什么。 */
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger className={className ?? 'kc-rail-tool'} aria-label={label} title={label}>
        {children}
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="bottom" align="start" sideOffset={4}>
          <Popover.Popup className="k-pop kc-cp-pop" aria-label={label}>
            <ColorPanel
              value={value}
              onChange={onChange}
              onPicked={() => setOpen(false)}
              thickness={thickness}
              onThickness={
                onThickness &&
                ((width) => {
                  onThickness(width)
                  setOpen(false)
                })
              }
              lineStyle={lineStyle}
              onLineStyle={
                onLineStyle &&
                ((style) => {
                  onLineStyle(style)
                  setOpen(false)
                })
              }
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
