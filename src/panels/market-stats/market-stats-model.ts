// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import type { BandSides } from '../kit/paint/book-band'

// 市场统计（OpenMarket Market Stats，2026-10-08 读自其用户指南与截图）的模型。三段，每段一个读数加一条小折线：
// - 头部：最新价与 TPS（每秒几笔，最近 10 秒的笔数 ÷ 10，跟磁带的速率一样）；
// - 盘口深度：离中间价 ±2.5% 以内的买、卖挂单额（跟流动性统计同一份算法，kit/book-band.ts），加失衡条；
// - 成交流：最近 24 小时累计的主动买、主动卖成交额（跟成交量统计同一份算法，kit/bar-flow.ts），加比例条。
// 小折线显示最近 15 分钟（#38 决定 4），10 秒一个点：TPS 与成交流来自逐笔（每格的笔数、主动买卖的 数量 × 价格），
// 深度是每个 10 秒格界那一刻的盘口。只画走完了的格：正在走的那一格还没满，画上去最右边总是往下掉。

export const SPARK_MS = 10_000
/** 15 分钟几个点。 */
export const SPARK_POINTS = 90
export const TPS_WINDOW_MS = 10_000

/** 走完了的最后一格的格初，与 15 分钟里第一格的格初。 */
export function sparkRange(now: number): { first: number; last: number } {
  const last = Math.floor(now / SPARK_MS) * SPARK_MS - SPARK_MS
  return { first: last - (SPARK_POINTS - 1) * SPARK_MS, last }
}

/** 一格（10 秒）的成交：笔数、其中分得出方向的笔数，与主动买、主动卖成交额（美元）。方向不明的只算笔数。 */
export type FlowCell = { count: number; sided: number; buy: number; sell: number }

/** 这一格的买卖算得出来：没有成交（0 就是 0），或者至少有一笔分得出方向。全是方向不明的，买卖写「—」，不写 0。 */
export const flowKnown = (cell: FlowCell) => cell.count === 0 || cell.sided > 0

/** 逐笔记进各格（格初 → 这一格）。 */
export function addTrades(cells: Map<number, FlowCell>, trades: readonly Trade[]): void {
  for (const trade of trades) {
    const time = Math.floor(trade.time / SPARK_MS) * SPARK_MS
    let cell = cells.get(time)
    if (!cell) cells.set(time, (cell = { count: 0, sided: 0, buy: 0, sell: 0 }))
    cell.count += 1
    if (trade.side === 'unknown') continue
    cell.sided += 1
    if (trade.side === 'buy') cell.buy += trade.amount * trade.price
    else cell.sell += trade.amount * trade.price
  }
}

/** 丢掉 before 之前的格。 */
export function pruneCells<T>(cells: Map<number, T>, before: number): void {
  for (const time of cells.keys()) if (time < before) cells.delete(time)
}

/** 15 分钟的点（最早的在前）。known 之前（历史没拉全）的格不知道，是 null；没有成交的格是 0。 */
export function flowPoints(cells: ReadonlyMap<number, FlowCell>, now: number, known: number): (FlowCell | null)[] {
  const { first } = sparkRange(now)
  return Array.from({ length: SPARK_POINTS }, (_, i) => {
    const time = first + i * SPARK_MS
    if (time < known) return null
    return cells.get(time) ?? { count: 0, sided: 0, buy: 0, sell: 0 }
  })
}

/** 15 分钟的深度点（最早的在前）：第 i 点是第 i 格格末那一刻的盘口（跟 TPS、成交流的同一格对齐），没采到是 null。 */
export function depthPoints(samples: ReadonlyMap<number, BandSides>, now: number): (BandSides | null)[] {
  const { first } = sparkRange(now)
  return Array.from({ length: SPARK_POINTS }, (_, i) => samples.get(first + (i + 1) * SPARK_MS) ?? null)
}

/** 每秒几笔：最近 10 秒的笔数 ÷ 10。times 是最近的成交时刻（升序）。 */
export function tradesPerSecond(times: readonly number[], now: number): number {
  let count = 0
  for (let i = times.length - 1; i >= 0 && times[i] > now - TPS_WINDOW_MS; i -= 1) count += 1
  return count / (TPS_WINDOW_MS / 1000)
}

/** 比例条：a 占 a + b 的几成；两边都是 0 是 null。 */
export const share = (a: number, b: number): number | null => (a + b > 0 ? a / (a + b) : null)
