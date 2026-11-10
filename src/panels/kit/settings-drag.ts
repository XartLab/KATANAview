// SPDX-License-Identifier: AGPL-3.0-only

// 设置窗拖标题栏挪开（看后面的图）：窗至少留一截在屏内，标题栏不能拖出屏幕上沿，否则拖出去就拖不回来了。

export type Offset = { x: number; y: number }
export type Box = { left: number; top: number; width: number }

/** 窗至少有这么宽留在屏内，拖不出去。取标题栏的高度 56px（原型定的，待用户看过），够抓住它。 */
export const KEEP_VISIBLE = 56

/**
 * 把拖动后的偏移夹到合法范围。start 是开始拖时窗的位置（含当时的偏移 base），next 是想要的偏移，
 * 夹完后：窗右边缘 ≥ KEEP_VISIBLE、左边缘 ≤ 视口宽 - KEEP_VISIBLE、上边缘在 0 与（视口高 - KEEP_VISIBLE）之间。
 */
export function clampOffset(
  next: Offset,
  base: Offset,
  start: Box,
  viewport: { width: number; height: number },
): Offset {
  const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
  const left = clamp(start.left + (next.x - base.x), KEEP_VISIBLE - start.width, viewport.width - KEEP_VISIBLE)
  const top = clamp(start.top + (next.y - base.y), 0, viewport.height - KEEP_VISIBLE)
  return { x: base.x + (left - start.left), y: base.y + (top - start.top) }
}
