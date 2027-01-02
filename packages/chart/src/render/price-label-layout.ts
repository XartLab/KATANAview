// SPDX-License-Identifier: AGPL-3.0-only

export const LABEL_LINE = 14
export const labelHeight = (lines: readonly string[]) => LABEL_LINE * lines.length + 4

/** 价格轴相邻胶囊间的最小呼吸间隙（CSS 像素）。 */
export const AXIS_LABEL_GAP = 2

/**
 * 价格轴标签互相让位（照 TradingView / lightweight-charts）：严格按真实价格坐标 y 排序（避免两行现价胶囊倒挂到更高价位之上），
 * 有 priority 的标签（主图现价）严格固定在真实价位 y（仅裁在 [0, height - h] 内，绝不被周围标签推挪），其余标签向其上下让位；
 * 若某侧空间不足而另一侧有空位，溢出标签借用另一侧空位并用细线指回真实价位。返回各标签顶边。
 */
export function placeLabels(
  labels: readonly { y: number; lines: readonly string[]; priority?: boolean }[],
  height: number,
  gap = 0,
): number[] {
  if (labels.length === 0) return []
  const order = labels
    .map((label, index) => {
      const h = labelHeight(label.lines)
      return { index, y: label.y, height: h, top: label.y - h / 2, priority: label.priority === true }
    })
    .sort((a, b) => a.y - b.y || a.index - b.index)

  let anchor = -1
  for (let i = order.length - 1; i >= 0; i--) {
    if (order[i].priority) {
      anchor = i
      break
    }
  }
  if (anchor >= 0) {
    const pinned = order[anchor]
    const anchorTop = Math.max(0, Math.min(height - pinned.height, pinned.top))
    const anchorBottom = anchorTop + pinned.height
    pinned.top = anchorTop

    const above = order.slice(0, anchor)
    const below = order.slice(anchor + 1)
    let aboveHeight = above.reduce((sum, item) => sum + item.height, 0)
    let belowHeight = below.reduce((sum, item) => sum + item.height, 0)
    const belowSpace = Math.max(0, height - anchorBottom)

    // 现价贴近上边或下边时，放不下的标签借用另一侧空位，现价本身不动。
    while (above.length > 0 && aboveHeight > anchorTop && belowHeight + above[above.length - 1].height <= belowSpace) {
      const moved = above.pop()!
      aboveHeight -= moved.height
      below.unshift(moved)
      belowHeight += moved.height
    }
    while (below.length > 0 && belowHeight > belowSpace && aboveHeight + below[0].height <= anchorTop) {
      const moved = below.shift()!
      belowHeight -= moved.height
      above.push(moved)
      aboveHeight += moved.height
    }

    if (above.length > 0) {
      const gapAbove = gap > 0 ? Math.max(0, Math.min(gap, (anchorTop - aboveHeight) / above.length)) : 0
      let upper = anchorTop - gapAbove
      for (let k = above.length - 1; k >= 0; k--) {
        above[k].top = Math.min(above[k].top, upper - above[k].height)
        upper = above[k].top - gapAbove
      }
      let floor = 0
      for (let k = 0; k < above.length; k++) {
        above[k].top = Math.max(above[k].top, floor)
        floor = above[k].top + above[k].height + gapAbove
      }
    }

    if (below.length > 0) {
      const gapBelow = gap > 0 ? Math.max(0, Math.min(gap, (belowSpace - belowHeight) / below.length)) : 0
      let lower = anchorBottom + gapBelow
      for (let k = 0; k < below.length; k++) {
        below[k].top = Math.max(below[k].top, lower)
        lower = below[k].top + below[k].height + gapBelow
      }
      let ceil = height
      for (let k = below.length - 1; k >= 0; k--) {
        below[k].top = Math.max(anchorBottom, Math.min(below[k].top, ceil - below[k].height))
        ceil = below[k].top - gapBelow
      }
    }
  } else {
    const totalHeight = order.reduce((sum, item) => sum + item.height, 0)
    const effectiveGap =
      order.length > 1 && gap > 0 ? Math.max(0, Math.min(gap, (height - totalHeight) / (order.length - 1))) : 0
    let bottom = 0
    for (const item of order) {
      item.top = Math.max(item.top, bottom)
      bottom = item.top + item.height + effectiveGap
    }
    let limit = height
    for (let k = order.length - 1; k >= 0; k--) {
      order[k].top = Math.max(0, Math.min(order[k].top, limit - order[k].height))
      limit = order[k].top - effectiveGap
    }
  }

  const tops = new Array<number>(labels.length)
  for (const item of order) tops[item.index] = item.top
  return tops
}
