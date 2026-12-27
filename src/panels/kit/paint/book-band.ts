// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel } from '@katanaview/chart'

// 统计面板（流动性统计、市场统计）共用的盘口深度：离中间价 ±2.5% 以内的买、卖挂单额（美元）。
// 范围取中间价（#38 决定 2；OpenMarket 的指南开头写中间价、后面写盘口最优价，取开头的），市场统计的深度也用它（#38 决定 4）。
// 中间价 = (买一 + 卖一) / 2。

export const BAND = 0.025
/** 每侧要几档：离中间价 2.5% 分成这么多档，档宽带来的误差在万分之一左右。 */
export const BAND_LEVELS = 200

/** 一刻的读数：买、卖两侧在范围里的挂单额（美元）。 */
export type BandSides = { bid: number; ask: number }

/** 一本盘口离中间价 ±2.5% 以内的买、卖挂单额（美元）；缺一边算不出中间价，是 null。 */
export function bandSides(bids: readonly DepthLevel[], asks: readonly DepthLevel[]): BandSides | null {
  let best = -Infinity
  let lowest = Infinity
  for (const level of bids) best = Math.max(best, level.price)
  for (const level of asks) lowest = Math.min(lowest, level.price)
  if (!Number.isFinite(best) || !Number.isFinite(lowest)) return null
  const mid = (best + lowest) / 2
  // 正好落在边上的那一档算进来（mid × 1.025 这类乘法会差出浮点尾巴）。
  const low = mid * (1 - BAND) * (1 - 1e-12)
  const high = mid * (1 + BAND) * (1 + 1e-12)
  let bid = 0
  let ask = 0
  for (const level of bids) if (level.price >= low) bid += level.price * level.amount
  for (const level of asks) if (level.price <= high) ask += level.price * level.amount
  return { bid, ask }
}

/**
 * 实时整本实际够到离中间价多远，最多 BAND：交易所只给有限的档（OKX 400 档，BTC 永续只到千分之一上下）时，深度只是这么宽里的，
 * 界面照实写，不写成 ±2.5%。缺一边是 0。
 */
export function bandReach(bids: ReadonlyMap<number, number>, asks: ReadonlyMap<number, number>): number {
  let [best, worst, lowest, highest] = [-Infinity, Infinity, Infinity, -Infinity]
  for (const price of bids.keys()) {
    best = Math.max(best, price)
    worst = Math.min(worst, price)
  }
  for (const price of asks.keys()) {
    lowest = Math.min(lowest, price)
    highest = Math.max(highest, price)
  }
  if (!Number.isFinite(best) || !Number.isFinite(lowest)) return 0
  const mid = (best + lowest) / 2
  return Math.min(BAND, (mid - worst) / mid, (highest - mid) / mid)
}

/** 实时整本（价格 → 量）换成档的列表。 */
export const levelsOf = (side: ReadonlyMap<number, number>): DepthLevel[] =>
  [...side].map(([price, amount]) => ({ price, amount }))

/**
 * 向数据源要历史时按多宽合并、每侧要几档：离中间价 2.5% 分成约 200 档，档宽是最小价位的整数倍。
 * 不知道价格时按最小价位、400 档（跟模拟市场不给 depth 时一样）。
 */
export function bandGrouping(price: number | null, tick: number): { group: number; depth: number } {
  if (!price || price <= 0) return { group: tick, depth: 400 }
  const ticks = Math.max(1, Math.floor((price * BAND) / BAND_LEVELS / tick))
  const decimals = Math.max(0, Math.ceil(-Math.log10(tick) - 1e-9))
  const group = Number((ticks * tick).toFixed(decimals))
  return { group, depth: Math.ceil((price * BAND) / group) + 2 }
}
