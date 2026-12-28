// SPDX-License-Identifier: AGPL-3.0-only
// 工作台按状态演示时把指针挪到某条线的标签上：在线所在的那一行从右往左找第一个命中这条线的点，给图的上层画布发 pointermove（跟真鼠标悬停同一条路）。
import type { ChartApi } from '@katanaview/chart'

export function hoverLine(api: ChartApi, root: HTMLElement, id: string, price: number): boolean {
  const y = api.priceToCoordinate(price)
  const overlay = root.querySelectorAll('canvas')[1]
  if (y === null || !overlay) return false
  const rect = overlay.getBoundingClientRect()
  for (let x = Math.floor(rect.width) - 1; x > 0; x -= 2) {
    const hit = api.hitAt(x, y)
    if (hit !== id && !hit?.startsWith(`${id}:`)) continue
    // 停在标签里面一点（不在 ✕ 上）
    const at = { clientX: rect.left + x - 24, clientY: rect.top + y, bubbles: true, pointerId: 1, pointerType: 'mouse' }
    overlay.dispatchEvent(new PointerEvent('pointermove', at))
    return true
  }
  return false
}

export function leaveChart(root: HTMLElement) {
  root
    .querySelectorAll('canvas')[1]
    ?.dispatchEvent(new PointerEvent('pointermove', { clientX: 0, clientY: 0, bubbles: true }))
}
