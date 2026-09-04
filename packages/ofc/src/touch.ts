// touch.ts —— 触控/pointer 手势的纯函数数学（Phase 1.5）。
//
// 引擎用 Pointer Events 统一鼠标与触控（pointerdown/move/up/cancel），本模块只做
// 可无 DOM 单测的几何/缩放/平移换算，不引用任何 DOM 类型。两个约定：
//   1. 坐标一律是画布局部像素（调用方已做 clientXY - getBoundingClientRect()）。
//   2. 缩放（捏合）作用于 barWidth，平移作用于 offset（距最右端回看的 bar 数）。
//      offset 符号沿用迁移前的拖拽语义：向右拖 → offset 增大（看更早的 bar）。

/** 一个活跃 pointer 的画布局部位置 */
export type PointerPos = { x: number; y: number }

/** 两指欧氏距离；任一指针缺失或非法返回 null（手势未成形，调用方不应继续） */
export function pointerDistance(a: PointerPos | null | undefined, b: PointerPos | null | undefined): number | null {
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
    return null
  }
  return Math.hypot(b.x - a.x, b.y - a.y)
}

/** 双指中点（捏合时平移的锚点）；缺任一指针返回 null */
export function pointerMidpoint(a: PointerPos | null | undefined, b: PointerPos | null | undefined): { x: number; y: number } | null {
  if (!a || !b || !Number.isFinite(a.x) || !Number.isFinite(a.y) || !Number.isFinite(b.x) || !Number.isFinite(b.y)) {
    return null
  }
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }
}

/**
 * 捏合缩放系数：当前距离 / 起始距离，钳进 [min, max]。
 * 起始距离非法或 ≤ 0 → 返回 1（不缩放，避免除零/NaN 撑坏 barWidth）。
 */
export function pinchFactor(startDist: number, curDist: number, min = 0.25, max = 4): number {
  if (!Number.isFinite(startDist) || startDist <= 0) return 1
  if (!Number.isFinite(curDist) || curDist <= 0) return 1
  return Math.min(max, Math.max(min, curDist / startDist))
}

/** 水平像素位移 → 平移的 bar 数（barW ≤ 0 或位移非法 → 0） */
export function pixelDeltaToBars(deltaPx: number, barW: number): number {
  if (!Number.isFinite(deltaPx) || !(barW > 0)) return 0
  return deltaPx / barW
}

/**
 * 钳位平移 offset 到 [0, max(0, totalBars - minVisible)]，并取整。
 * 迁移前引擎用字面量 4（至少 4 根 bar 可见）——本函数把该铁律收口为可测的参数。
 */
export function clampPan(offset: number, totalBars: number, minVisible = 4): number {
  if (totalBars <= 0) return 0
  const max = Math.max(0, totalBars - minVisible)
  return Math.max(0, Math.min(max, Math.round(offset)))
}
