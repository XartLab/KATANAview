import type { DepthLevel } from '@katanaview/chart'

// 流动性统计（OpenMarket Liquidity Stats，2026-10-08 读自其用户指南与截图）的模型：离中间价 2.5% 以内的限价单有多少
// （美元），买、卖各一条线，最近 24 小时、30 分钟一格。
// - 范围取中间价 ±2.5%（#38 决定 2；指南开头写中间价、后面写盘口最优价，取开头的）。中间价 = (买一 + 卖一) / 2。
// - 每一格取格内每分钟一本的平均（#38 决定 3）：只取格末那一本会被瞬间的撤单带偏。
// - 不指着图：现在的盘口，跟上一格（走完的那一格）的平均比；指着某一格：那一格的平均，跟它前一格比
//   （指南：悬停时百分比是跟前一格比；不悬停时比什么没写，跟上一格比最接近「刚才多了还是少了」）。
// 格按 UTC 对齐（跟成交量统计、K 线一样）。

export const BAND = 0.025
export const SAMPLE_MS = 60_000
export const BUCKET_MS = 30 * 60_000
/** 24 小时几格。 */
export const WINDOW = 48
/** 每侧要几档：离中间价 2.5% 分成这么多档，档宽带来的误差在万分之一左右。 */
export const BAND_LEVELS = 200

/** 一刻的读数：买、卖两侧在范围里的挂单额（美元）。 */
export type BandSides = { bid: number; ask: number }
export type Sample = BandSides & { time: number }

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

/** 实时整本（价格 → 量）换成档的列表。 */
export const levelsOf = (side: ReadonlyMap<number, number>): DepthLevel[] => [...side].map(([price, amount]) => ({ price, amount }))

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

/** 一格：格内各分钟的平均；格里一本都没有（数据源没有记录）时是 null。 */
export type LiquidityBucket = { time: number; bid: number; ask: number } | null

/** now 所在的那一格往前 count 格（最早的在前）的平均；最后一格是正在走的那一格，平均到现在采到的。 */
export function bucketAverages(samples: readonly Sample[], now: number, count: number): { time: number; bucket: LiquidityBucket }[] {
  const last = Math.floor(now / BUCKET_MS) * BUCKET_MS
  const first = last - (count - 1) * BUCKET_MS
  const sums = new Map<number, { bid: number; ask: number; n: number }>()
  for (const sample of samples) {
    const time = Math.floor(sample.time / BUCKET_MS) * BUCKET_MS
    if (time < first || time > last) continue
    const sum = sums.get(time) ?? { bid: 0, ask: 0, n: 0 }
    sum.bid += sample.bid
    sum.ask += sample.ask
    sum.n += 1
    sums.set(time, sum)
  }
  const out: { time: number; bucket: LiquidityBucket }[] = []
  for (let time = first; time <= last; time += BUCKET_MS) {
    const sum = sums.get(time)
    out.push({ time, bucket: sum ? { time, bid: sum.bid / sum.n, ask: sum.ask / sum.n } : null })
  }
  return out
}

/** 头部的读数。time 是指着的那一格（null：没指着，读数是现在的盘口）；change 是百分比，没得比是 null。 */
export type LiquidityReadout = { time: number | null; total: number; change: number | null; bid: number; ask: number }

const total = (sides: BandSides) => sides.bid + sides.ask
const percent = (now: number, before: number) => (before > 0 ? (now / before - 1) * 100 : null)

/**
 * buckets 是 49 格（最后 48 格上图，最前面那格只给第一格比）；live 是现在的盘口；hover 是指着上图的第几格。
 * 指着的格没有数、或者没指着又还没有实时盘口，是 null。
 */
export function liquidityReadout(buckets: readonly { time: number; bucket: LiquidityBucket }[], live: BandSides | null, hover: number | null): LiquidityReadout | null {
  if (hover === null) {
    if (!live) return null
    const before = buckets[buckets.length - 2]?.bucket
    return { time: null, total: total(live), change: before ? percent(total(live), total(before)) : null, bid: live.bid, ask: live.ask }
  }
  const offset = buckets.length - WINDOW
  const bucket = buckets[hover + offset]?.bucket
  if (!bucket) return null
  const before = buckets[hover + offset - 1]?.bucket
  return { time: bucket.time, total: total(bucket), change: before ? percent(total(bucket), total(before)) : null, bid: bucket.bid, ask: bucket.ask }
}
