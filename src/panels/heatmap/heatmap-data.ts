// SPDX-License-Identifier: AGPL-3.0-only
import type { HeatBubble } from '@katanaview/chart/gpu'
import type { Trade } from '@katanaview/chart'
import { askBucket, bidBucket, groupSide } from '../kit/toolbar/grouping'
import { MIN_BUBBLE_RADIUS } from './heatmap-view'

// 热力图的数据整理：纯函数与小容器，画家（Worker）用。
// - 盘口 → 一列：两侧按合并档位归并（买单往下、卖单往上，跟市场深度一样），买一卖一取归并后的档。
// - 成交：按时间存一份（按 id 去重，先订再拉不重不漏），画的时候再按聚合窗与档位合成气泡、按像素宽的桶合成成交量。
//   存原始价格：换合并档位不用重拉。

/** 盘口按档位归并成一列：档 → 量，加上买一、卖一（档）。 */
export function bookColumn(
  bids: ReadonlyMap<number, number>,
  asks: ReadonlyMap<number, number>,
  tick: number,
  step: number,
) {
  const levels = groupSide(bids, tick, step, 'bid')
  let bid: number | null = null
  for (const level of levels.keys()) if (bid === null || level > bid) bid = level
  let ask: number | null = null
  for (const [level, amount] of groupSide(asks, tick, step, 'ask')) {
    levels.set(level, (levels.get(level) ?? 0) + amount)
    if (ask === null || level < ask) ask = level
  }
  return { levels, bid, ask }
}

/** 成交落在哪一档：主动买往上归、主动卖往下归（跟市场深度的 Buys / Sells 列一样）；方向不明的按四舍五入。 */
export function tradeLevel(trade: Pick<Trade, 'price' | 'side'>, tick: number, step: number): number {
  const ticks = Math.round(trade.price / tick)
  if (trade.side === 'buy') return askBucket(ticks, step)
  if (trade.side === 'sell') return bidBucket(ticks, step)
  return Math.round(ticks / step)
}

/** 按时间存的成交：按 id 去重，超过容量丢最老的。 */
export class TradeLog {
  private trades: Trade[] = []
  private readonly ids = new Set<string>()

  readonly capacity: number
  constructor(capacity: number) {
    this.capacity = capacity
  }

  get size(): number {
    return this.trades.length
  }

  add(batch: readonly Trade[]): boolean {
    const fresh: Trade[] = []
    for (const trade of batch) {
      if (this.ids.has(trade.id)) continue
      this.ids.add(trade.id)
      fresh.push(trade)
    }
    if (fresh.length === 0) return false
    const last = this.trades.at(-1)?.time ?? -Infinity
    const ordered = fresh.every((trade, index) => trade.time >= (index === 0 ? last : fresh[index - 1].time))
    this.trades = ordered ? this.trades.concat(fresh) : this.trades.concat(fresh).sort((a, b) => a.time - b.time)
    if (this.trades.length > this.capacity) {
      const dropped = this.trades.splice(0, this.trades.length - this.capacity)
      for (const trade of dropped) this.ids.delete(trade.id)
    }
    return true
  }

  /** 时间在 [from, to] 里的成交，升序。 */
  between(from: number, to: number): Trade[] {
    return this.trades.slice(lowerBound(this.trades, from), lowerBound(this.trades, to + 1))
  }

  /** 最新的一笔（时间最大的）；还没有成交是 undefined。最新成交价线用。 */
  get last(): Trade | undefined {
    return this.trades.at(-1)
  }

  /** 时间早于 time 的成交里主动买减主动卖的累计量（CVD 的起点；方向不明的不算）。从仍留着的最老一笔起算。 */
  deltaBefore(time: number): number {
    let sum = 0
    for (let i = 0, end = lowerBound(this.trades, time); i < end; i += 1) {
      const trade = this.trades[i]
      if (trade.side === 'buy') sum += trade.amount
      else if (trade.side === 'sell') sum -= trade.amount
    }
    return sum
  }

  clear(): void {
    this.trades = []
    this.ids.clear()
  }
}

function lowerBound(trades: readonly Trade[], time: number): number {
  let low = 0
  let high = trades.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (trades[middle].time < time) low = middle + 1
    else high = middle
  }
  return low
}

/** 聚合窗与成交量桶的时长都取这些整数（毫秒），缩放时窗口不连续变，气泡不会一直重排。 */
export const WINDOW_LADDER = [
  100, 200, 250, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000,
  1_800_000, 3_600_000,
]

/** 不短于 ms 的最短一档。 */
export function ladderWindow(ms: number): number {
  return WINDOW_LADDER.find((step) => step >= ms) ?? WINDOW_LADDER[WINDOW_LADDER.length - 1]
}

export type BubbleOptions = {
  tick: number
  step: number
  windowMs: number
  maxRadius: number
  calc: 'volume' | 'delta'
  fill: 'pie' | 'dominant'
}

/** 图例用的气泡读数：画出来的气泡里最大与中位的一个（量、半径），以及刚好画得出的最小量（见 HeatmapLegend）。 */
export type BubbleStats = {
  large: { amount: number; radius: number }
  median: { amount: number; radius: number }
  minimum: number
}

/**
 * 成交合成气泡：同一聚合窗、同一档的合成一个，画在窗的中间（窗还没走完时画在最后一笔那里，不画到「现在」右边去）。大小按 Volume（买卖总量）或 Delta（买卖之差的绝对值），
 * 面积跟量成正比，最大的那个是 maxRadius；Pie 按卖出占比分扇形，Dominant 只用多的那一边的颜色。
 * 方向不明的成交不进气泡（分不出颜色）。
 */
export function clusterTrades(trades: readonly Trade[], options: BubbleOptions): HeatBubble[] {
  return clusterWithStats(trades, options).bubbles
}

/**
 * 同 clusterTrades，另给图例要的读数：最大、中位的量与半径取自画出来的气泡（半径不到 MIN_BUBBLE_RADIUS 的不画，也不进中位）。
 * 取中位而不是平均：气泡的量差几个数量级，平均会被一两个大单拉高，图例里的小圆就不像画面上常见的那一种了；个数是偶数时取偏小的那个。
 * minimum：半径 = maxRadius × √(量 / 最大量) 等于 MIN_BUBBLE_RADIUS 时的量，即 最大量 × (MIN_BUBBLE_RADIUS / maxRadius)²。
 */
export function clusterWithStats(
  trades: readonly Trade[],
  options: BubbleOptions,
): { bubbles: HeatBubble[]; stats: BubbleStats | null } {
  const cells = new Map<string, { time: number; last: number; level: number; buy: number; sell: number }>()
  for (const trade of trades) {
    if (trade.side === 'unknown') continue
    const window = Math.floor(trade.time / options.windowMs)
    const level = tradeLevel(trade, options.tick, options.step)
    const key = `${window}:${level}`
    let cell = cells.get(key)
    if (!cell)
      cells.set(key, (cell = { time: (window + 0.5) * options.windowMs, last: trade.time, level, buy: 0, sell: 0 }))
    cell.last = Math.max(cell.last, trade.time)
    if (trade.side === 'buy') cell.buy += trade.amount
    else cell.sell += trade.amount
  }
  const sized = [...cells.values()].map((cell) => ({
    ...cell,
    size: options.calc === 'delta' ? Math.abs(cell.buy - cell.sell) : cell.buy + cell.sell,
  }))
  const largest = sized.reduce((max, cell) => Math.max(max, cell.size), 0)
  if (largest <= 0) return { bubbles: [], stats: null }
  const out: HeatBubble[] = []
  const shown: { size: number; radius: number }[] = []
  const radiusOf = (size: number) => options.maxRadius * Math.sqrt(size / largest)
  for (const cell of sized) {
    if (cell.size <= 0) continue
    const total = cell.buy + cell.sell
    const sell = options.fill === 'pie' ? cell.sell / total : cell.sell > cell.buy ? 1 : 0
    const radius = radiusOf(cell.size)
    if (radius < MIN_BUBBLE_RADIUS) continue
    out.push({ time: Math.min(cell.time, cell.last), level: cell.level, radius, sell })
    shown.push({ size: cell.size, radius })
  }
  if (shown.length === 0) return { bubbles: out, stats: null }
  shown.sort((a, b) => a.size - b.size)
  const median = shown[(shown.length - 1) >> 1]
  const top = shown[shown.length - 1]
  return {
    bubbles: out,
    stats: {
      large: { amount: top.size, radius: top.radius },
      median: { amount: median.size, radius: median.radius },
      minimum: largest * (MIN_BUBBLE_RADIUS / options.maxRadius) ** 2,
    },
  }
}

export type VolumeBin = { time: number; buy: number; sell: number; /** 笔数（买卖两边加起来）。 */ count: number }

/** 成交量按 binMs 一桶：主动买、主动卖分开记（底部的成交量细条，红绿分开）。 */
export function volumeBins(trades: readonly Trade[], binMs: number): VolumeBin[] {
  const bins = new Map<number, VolumeBin>()
  for (const trade of trades) {
    if (trade.side === 'unknown') continue
    const index = Math.floor(trade.time / binMs)
    let bin = bins.get(index)
    if (!bin) bins.set(index, (bin = { time: index * binMs, buy: 0, sell: 0, count: 0 }))
    bin.count += 1
    if (trade.side === 'buy') bin.buy += trade.amount
    else bin.sell += trade.amount
  }
  return [...bins.values()].sort((a, b) => a.time - b.time)
}

export type CvdPoint = { time: number; value: number }

/**
 * CVD（累计 Delta）：从 base 起，每桶末尾的累计买减卖。只给有成交的桶出点；折线在没成交的桶之间保持原值，画的时候直接连线即可。
 * flowsurface 的热力图只有 Volume / Spread / Depth / Volume Profile 四个指标，没有 CVD（2026-10-22 读自其 data/src/chart/heatmap/indicators.rs），所以这里自己按定义累加。
 */
export function cvdPoints(trades: readonly Trade[], binMs: number, base: number): CvdPoint[] {
  let sum = base
  return volumeBins(trades, binMs).map((bin) => ({ time: bin.time + binMs, value: (sum += bin.buy - bin.sell) }))
}
