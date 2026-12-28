// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { placeNear, type Point } from './hover-card'

// 图上跟着光标的框（浮动数据窗、悬停卡）：摆在 anchor 的右下，放不下就翻到另一边，不伸出图外（hover-card.ts 的 placeNear）。
// 框的大小要画出来才量得到，所以在布局后、绘制前量一次再摆：用户看到的第一帧就在对的位置。不接指针事件，光标穿过它照样落在图上。

export function FloatingBox({
  anchor,
  gap,
  className,
  label,
  children,
}: {
  /** 相对绘图区左上角的点。 */
  anchor: Point
  gap: Point
  className: string
  label: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const box = ref.current
    const parent = box?.offsetParent
    if (!box || !(parent instanceof HTMLElement)) return
    const { left, top } = placeNear(
      anchor,
      { width: box.offsetWidth, height: box.offsetHeight },
      { width: parent.clientWidth, height: parent.clientHeight },
      gap,
    )
    box.style.left = `${left}px`
    box.style.top = `${top}px`
  })
  return (
    <div ref={ref} className={className} role="tooltip" aria-label={label}>
      {children}
    </div>
  )
}
