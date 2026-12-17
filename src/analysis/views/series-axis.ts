// SPDX-License-Identifier: AGPL-3.0-only
// 序列图（SeriesView）的悬停：按鼠标在绘图区的横向位置找最近的一点（series-events.ts 的 pointPosition 的反函数）。

/**
 * 鼠标在绘图区横向的位置（0 到 1）落在第几点：有柱时按格（第 i 格占 [i / n, (i + 1) / n)），只有线时取最近的点。
 * 出了绘图区的夹到头尾；没有点是 null。
 */
export function pointIndex(at: number, n: number, centered: boolean): number | null {
  if (n <= 0 || !Number.isFinite(at)) return null
  const index = centered || n === 1 ? Math.floor(at * n) : Math.round(at * (n - 1))
  return Math.min(n - 1, Math.max(0, index))
}
