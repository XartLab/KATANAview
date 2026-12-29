// SPDX-License-Identifier: AGPL-3.0-only
// 序列图（SeriesView）的纵轴刻度与悬停：刻度按量程定小数位，悬停按鼠标在绘图区的横向位置找最近的一点（pointPosition 的反函数）。

import type { ValueFormat } from '../format'

/**
 * 纵轴刻度写几位小数：量程大就少写（情绪分 36 到 83 写「83」，不写「83.00」），量程小才多写，免得两头写成一样的数。
 * 百分比按乘 100 以后的量程算。只管 number 与 percent；别的格式（compact 的 K/M/B、万亿）有自己的写法，返回 undefined。
 */
export function axisDigits(format: ValueFormat, lo: number, hi: number): number | undefined {
  if (format !== 'number' && format !== 'percent') return undefined
  const span = Math.abs(hi - lo) * (format === 'percent' ? 100 : 1)
  return span >= 20 ? 0 : span >= 2 ? 1 : 2
}

/**
 * 鼠标在绘图区横向的位置（0 到 1）落在第几点：有柱时按格（第 i 格占 [i / n, (i + 1) / n)），只有线时取最近的点。
 * 出了绘图区的夹到头尾；没有点是 null。
 */
export function pointIndex(at: number, n: number, centered: boolean): number | null {
  if (n <= 0 || !Number.isFinite(at)) return null
  const index = centered || n === 1 ? Math.floor(at * n) : Math.round(at * (n - 1))
  return Math.min(n - 1, Math.max(0, index))
}

/** 第 index 点在绘图区横向的位置（0 到 1）：有柱时第 i 根柱的中心是 (i + 0.5) / n，只有线时第 i 个点是 i / (n − 1)。 */
export const pointPosition = (index: number, n: number, centered: boolean): number =>
  centered || n <= 1 ? (index + 0.5) / Math.max(1, n) : index / (n - 1)
