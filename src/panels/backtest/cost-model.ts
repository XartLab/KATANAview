// SPDX-License-Identifier: AGPL-3.0-only

// 成本拨杆（#1105）的画法：分布怎么分格、滑块拨到多大。成本怎么算在 @katanaview/market/backtest-cost。

const BP = 10_000
const percentToBp = 100

export const toBp = (percent: number) => Number((percent * percentToBp).toFixed(6))
export const toPercent = (bp: number) => Number((bp / percentToBp).toFixed(6))

/** 1bp 以下写两位小数，不然平衡点 0.16bp 会写成 0.2bp。 */
export const bpText = (value: number) => `${value.toFixed(value !== 0 && Math.abs(value) < 1 ? 2 : 1)}bp`

const STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 10_000]
const EDGES = [...STEPS.map((edge) => -edge).reverse(), 0, ...STEPS]

/** 分布的一格：from ≤ 每边毛利 < to；两头的格收下所有更远的。 */
export type CostBin = { from: number; to: number; count: number; /** 其中不够付自己成本的几笔。 */ lost: number }

/**
 * 每边毛利的分布。格子近 0 处密、远处疏（1、2、5、10……bp）：成本只有几 bp，等宽的格会把它挤成一条缝。
 * 至少画到 −5 和 reach（滑块能拨到的最大成本），线不会跑出图。
 */
export function costBins(trades: readonly { edge: number; cost: number }[], reach: number): CostBin[] {
  const edges = trades.map((trade) => trade.edge)
  const low = edges.reduce((least, value) => Math.min(least, value), -5)
  const high = edges.reduce((most, value) => Math.max(most, value), Math.max(20, reach))
  const start = Math.max(0, EDGES.findIndex((edge) => edge > low) - 1)
  const above = EDGES.findIndex((edge) => edge >= high)
  const end = above < 0 ? EDGES.length - 1 : above
  const bins = EDGES.slice(start, end).map((from, index) => ({
    from,
    to: EDGES[start + index + 1]!,
    count: 0,
    lost: 0,
  }))
  for (const { edge, cost } of trades) {
    const bin = bins[binOf(bins, edge)]!
    bin.count++
    if (edge < cost) bin.lost++
  }
  return bins
}

export function binOf(bins: readonly CostBin[], value: number): number {
  const index = bins.findIndex((bin) => value < bin.to)
  return index < 0 ? bins.length - 1 : index
}

/** 某个 bp 画在横向哪里（0–1）；每格一样宽，格里按比例。 */
export function placeOf(bins: readonly CostBin[], value: number): number {
  const index = binOf(bins, value)
  const { from, to } = bins[index]!
  return (index + Math.min(1, Math.max(0, (value - from) / (to - from)))) / bins.length
}

export function valueAt(bins: readonly CostBin[], place: number): number {
  const at = Math.min(1, Math.max(0, place)) * bins.length
  const index = Math.min(bins.length - 1, Math.floor(at))
  const { from, to } = bins[index]!
  return from + (at - index) * (to - from)
}

/** 手续费滑块拨到多大（bp）：至少 10，看得到平衡点的两倍，最多 50。 */
export function commissionReach(commission: number, breakEven: number | null): number {
  const want = Math.max(10, Math.min(50, (breakEven ?? 0) * 2), commission)
  return Math.ceil(want / 10) * 10
}

/** 滑点滑块：一格几跳、最多几跳。一格约 0.1bp、最多约 10bp，但不小于一跳、十跳。 */
export function slippageScale(ticks: number, tick: number, price: number): { step: number; max: number } {
  const perBp = tick > 0 && price > 0 ? price / BP / tick : 0
  const step = Math.max(1, Math.round(perBp / 10))
  return { step, max: Math.max(10, step * 100, Math.ceil(ticks / step) * step) }
}
