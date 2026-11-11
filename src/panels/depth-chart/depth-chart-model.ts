// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel } from '@katanaview/chart'

// 深度曲线的模型（纯函数）：累计挂单量、对称窗口、bp 档位内的量与比、指针处的读数。
// 算法照 zadescoxp/order-flow-screener（Apache-2.0，提交 3b895b7）components/DepthOfMarket.tsx 的 cumulative、depthWithin，
// 以及画图里「以中间价为中心、左右各取同样价格距离」的 reach 做法；2026-11-12 读自其源码。niceStep 照 lib/chartUtils.ts。
// 画布、样式、文案都按我们自己的做法重写（画在 Worker 里，文案走 Lingui）。

/** 每侧最多取离最优价最近的几档来累计。出处：参照的 MAX_LEVELS = 100，没有别的依据；待定（#1778）。 */
export const MAX_LEVELS = 100

/** 底部读数看的两个距中间价的档位（bp，万分之一）。出处：参照写死的 ±10、±25，没有别的依据；待定（#1778）。 */
export const DEPTH_BANDS_BP = [10, 25] as const
export type DepthBand = (typeof DEPTH_BANDS_BP)[number]

/** 一档累计：price 是这一档的价，cum 是从最优价累加到这一档（含）的量。 */
export type CumPoint = { price: number; cum: number }

/** 排好序的整本：买盘从高到低，卖盘从低到高；量不大于 0 的档不要。 */
export type SortedBook = { bids: DepthLevel[]; asks: DepthLevel[] }

export function sortedBook(bids: ReadonlyMap<number, number>, asks: ReadonlyMap<number, number>): SortedBook {
  const side = (map: ReadonlyMap<number, number>) =>
    [...map].filter(([, amount]) => amount > 0).map(([price, amount]) => ({ price, amount }))
  return {
    bids: side(bids).sort((a, b) => b.price - a.price),
    asks: side(asks).sort((a, b) => a.price - b.price),
  }
}

/** 中间价 = (最优买价 + 最优卖价) / 2；缺一边算不出，是 null。levels 要排好序。 */
export function midPrice(book: SortedBook): number | null {
  const bid = book.bids[0]
  const ask = book.asks[0]
  return bid && ask ? (bid.price + ask.price) / 2 : null
}

/** 从最优价往外累加，最多 max 档。 */
export function cumulative(levels: readonly DepthLevel[], max = MAX_LEVELS): CumPoint[] {
  let cum = 0
  return levels.slice(0, max).map((level) => ({ price: level.price, cum: (cum += level.amount) }))
}

export type DepthCurve = {
  mid: number
  /** 窗口左右端：中间价两边各 reach，两边都画得到头。 */
  min: number
  max: number
  bids: CumPoint[]
  asks: CumPoint[]
  /** 纵轴上端：窗口里两边累计量的较大者再留一成；都是 0 时是 1。 */
  top: number
}

/**
 * 画曲线要的数。窗口取两边各自取到的最远一档里较近的那个距离（对称），缺一边、买卖价倒挂（窗口宽度不大于 0）时是 null。
 */
export function depthCurve(book: SortedBook, maxLevels = MAX_LEVELS): DepthCurve | null {
  const mid = midPrice(book)
  if (mid === null) return null
  const bids = cumulative(book.bids, maxLevels)
  const asks = cumulative(book.asks, maxLevels)
  const reach = Math.min(mid - bids[bids.length - 1].price, asks[asks.length - 1].price - mid)
  if (!(reach > 0)) return null
  const min = mid - reach
  const max = mid + reach
  const visibleBids = bids.filter((point) => point.price >= min)
  const visibleAsks = asks.filter((point) => point.price <= max)
  const top = Math.max(visibleBids.at(-1)?.cum ?? 0, visibleAsks.at(-1)?.cum ?? 0) * 1.1 || 1
  return { mid, min, max, bids: visibleBids, asks: visibleAsks, top }
}

/** 离中间价 bps（bp）以内的挂单量。边上的一档算进来（乘除会差出浮点尾巴）。levels 不必排序。 */
export function depthWithin(levels: readonly DepthLevel[], mid: number, bps: number): number {
  const limit = ((mid * bps) / 10_000) * (1 + 1e-12)
  let sum = 0
  for (const level of levels) if (Math.abs(level.price - mid) <= limit) sum += level.amount
  return sum
}

/** 买量比卖量；卖量是 0 时没有比值（null）。 */
export const bidAskRatio = (bid: number, ask: number): number | null => (ask > 0 ? bid / ask : null)

export type BandDepth = { band: DepthBand; bid: number; ask: number; ratio: number | null }

/** 底部读数：每个档位里的买量、卖量、买卖比。算不出中间价是 null。 */
export function bandDepths(book: SortedBook): BandDepth[] | null {
  const mid = midPrice(book)
  if (mid === null) return null
  return DEPTH_BANDS_BP.map((band) => {
    const bid = depthWithin(book.bids, mid, band)
    const ask = depthWithin(book.asks, mid, band)
    return { band, bid, ask, ratio: bidAskRatio(bid, ask) }
  })
}

/** 指针处的读数：价格、距中间价多少 bp、到这一档为止的累计量（中间价左边是买盘，右边是卖盘）。 */
export type DepthHover = { price: number; bp: number; side: 'bid' | 'ask'; cum: number }

export function hoverAt(book: SortedBook, mid: number, price: number): DepthHover {
  const side = price < mid ? 'bid' : 'ask'
  let cum = 0
  if (side === 'bid') {
    for (const level of book.bids) if (level.price >= price) cum += level.amount
  } else {
    for (const level of book.asks) if (level.price <= price) cum += level.amount
  }
  return { price, bp: ((price - mid) / mid) * 10_000, side, cum }
}

/** 「好看的」刻度间隔：约 targetTicks 格，取 1、2、2.5、5、10 的十的幂倍。照参照的 niceStep。 */
export function niceStep(range: number, targetTicks: number): number {
  if (!(range > 0) || !Number.isFinite(range)) return 1
  const raw = range / Math.max(1, targetTicks)
  const magnitude = 10 ** Math.floor(Math.log10(raw))
  const n = raw / magnitude
  const nice = n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10
  return nice * magnitude
}
