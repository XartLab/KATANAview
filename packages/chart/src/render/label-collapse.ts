// SPDX-License-Identifier: AGPL-3.0-only

// 图上标记的文字密集时收起（#1124 写的规则：碰撞判定按屏幕像素的文字包围盒，相邻标记的文字重叠就都只画形状、不写字；
// 照 TradingView 缩小后 label 收起，具体规则待核对）。#1132 先给大单的气泡用；#1124 的形状标记、悬停出字以后接同一个函数。

/** 一段字在画布上占的矩形（设备像素）。 */
export type LabelBox = { left: number; top: number; right: number; bottom: number }

/**
 * 每段字写不写：跟任何一段别的字的框相交（边贴着不算）就不写，两段都不写；null（本来就没字）不参与。
 * 按左边排序后往右扫，只比横向还挨着的，标记多的时候不用两两全比。
 */
export function labelsShown(boxes: readonly (LabelBox | null)[]): boolean[] {
  const shown = boxes.map((box) => box !== null)
  const order = boxes.flatMap((box, index) => (box ? [index] : [])).sort((a, b) => boxes[a]!.left - boxes[b]!.left)
  for (let at = 0; at < order.length; at++) {
    const a = boxes[order[at]]!
    for (let next = at + 1; next < order.length; next++) {
      const b = boxes[order[next]]!
      if (b.left >= a.right) break
      if (a.top < b.bottom && b.top < a.bottom) {
        shown[order[at]] = false
        shown[order[next]] = false
      }
    }
  }
  return shown
}
