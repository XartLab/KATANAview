// SPDX-License-Identifier: AGPL-3.0-only
import type { PrimitiveScope } from './primitive'

/** 同侧两个箭头之间至少留半个箭头宽。所有距离均为 CSS 像素。 */
export function mergeArrows(distance: number, width: number) {
  return distance < width * 1.5
}

/** 箭头跨过邻柱时也要避开影线。 */
export function arrowPrice({ bars, barSpacing }: PrimitiveScope, index: number, half: number, below: boolean) {
  const reach = Math.floor(half / barSpacing + 0.5)
  const last = Math.min(bars.length - 1, index + reach)
  let price = below ? bars[index].low : bars[index].high
  for (let i = Math.max(0, index - reach); i <= last; i++) {
    price = below ? Math.min(price, bars[i].low) : Math.max(price, bars[i].high)
  }
  return price
}

/** 沿远离影线的方向移到价格标注外侧。 */
export function clearLabels(scope: PrimitiveScope, x: number, half: number, edge: number, out: number, height: number) {
  if (!scope.labels) return edge
  for (const box of scope.labels) {
    if (box.right < x - half || box.left > x + half) continue
    if (out > 0 && edge < box.bottom && edge + height > box.top) edge = box.bottom
    if (out < 0 && edge > box.top && edge - height < box.bottom) edge = box.top
  }
  return edge
}
