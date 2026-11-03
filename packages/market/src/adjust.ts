// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust, Bar, BarsRequest } from '@katanaview/chart/datafeed'
import { parseFrame } from './frames'
import { withResample } from './resample-feed'
import type { ServedFeed, ServedStatusListener } from './wire/source'

// 复权（#460）：数据源给不复权价加复权因子，这里按比例口径算前、后复权，在本机服务里算好下发，前端只拿结果。
//
// 口径：比例（等比）复权，不用「逐次减每股分红」的等差口径（早年的价会被减成负数，#460）。
// - 一次除权除息的比例 = 除权除息前一天的收盘价 ÷ 除权（息）参考价；参考价是交易所口径：
//   （前收盘价 − 每股现金红利 + 配股价 × 每股配股数）÷（1 + 每股送转股数 + 每股配股数）
//   （上交所交易规则 3.3.15 条「除权（息）参考价格」的计算公式，深交所交易规则同名条款同一公式；条号沿用 #454 调研笔记，2026-10-21 读，待核对）。
// - 后复权因子 = 到这一天为止各次比例的连乘（最早一项之前是 1）：新浪 hfq.js 给的就是它（交易所连接器的 sina.ts）。
//   后复权价 = 不复权价 × 这一根所在那天的因子；前复权价 = 不复权价 × 这一根的因子 ÷ 最新的因子（新浪 qfq.js 就是 hfq 除以最新一项）。
// - 开高低收按同一个比例调；量不调（同东方财富、新浪复权 K 线的做法：复权只改价）。不取整到最小价位：取整会把早年低价股的价抹平。
//
// 跨好几天的柱（周、月、多日）不能整根乘一个因子：除权日落在一根周线中间时，那一周前半截的价要按旧因子调。所以这类周期先取复权好的日线，
// 再按周期的桶合（resample-feed.ts，跟合成周期同一套桶）；日线和日内的柱都在一天之内，整根乘当天的因子就对。

/** 一项后复权因子：从 time（除权除息日的 UTC 0 点，跟日线的时间戳同一个约定）起生效的累计乘数。 */
export type AdjustFactor = { time: number; factor: number }

export type AdjustOptions = {
  /** 这个品种的后复权因子，按生效时间从早到晚；没有除权除息的品种给空表。 */
  factors: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>
}

/** 一次除权除息的比例（前收盘价 ÷ 除权参考价）。每股的数：10 送 3 派 5 是 bonus 0.3、cash 0.5。 */
export function exRightsRatio(event: {
  prevClose: number
  cash?: number
  bonus?: number
  rights?: number
  rightsPrice?: number
}): number {
  const { prevClose, cash = 0, bonus = 0, rights = 0, rightsPrice = 0 } = event
  const reference = (prevClose - cash + rightsPrice * rights) / (1 + bonus + rights)
  return prevClose / reference
}

/** time 那一刻生效的后复权因子（最早一项之前是 1）。factors 按时间从早到晚。 */
export function factorAt(factors: readonly AdjustFactor[], time: number): number {
  let low = 0
  let high = factors.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (factors[mid].time <= time) low = mid + 1
    else high = mid
  }
  return low === 0 ? 1 : factors[low - 1].factor
}

/** 每一根都在一天之内的柱（日线、日内）按复权方式调价；none 原样返回。跨天的柱用 withAdjustment，不直接调。 */
export function adjustBars(bars: readonly Bar[], factors: readonly AdjustFactor[], adjust: Adjust): Bar[] {
  if (adjust === 'none' || factors.length === 0) return [...bars]
  const base = adjust === 'forward' ? factors[factors.length - 1].factor : 1
  return bars.map((bar) => {
    const ratio = factorAt(factors, bar.time) / base
    if (ratio === 1) return bar
    return { ...bar, open: bar.open * ratio, high: bar.high * ratio, low: bar.low * ratio, close: bar.close * ratio }
  })
}

/** 这个周期的一根会不会跨天（周、月、多日）：跨天的从复权好的日线合。 */
function spansDays(interval: string): boolean {
  const frame = parseFrame(interval)
  if (!frame) return false
  return frame.unit === 'W' || frame.unit === 'MN' || (frame.unit === 'D' && frame.n > 1)
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

/**
 * 给数据源套上复权：getBars、subscribeBars 收到 forward / backward 时，向里面的数据源要不复权的柱，按 options.factors 调好再给；
 * 没带 adjust 或 none 的原样透传，里面的数据源永远只看到不复权的请求（它的缓存、续传都不用知道复权）。
 * 因子每次都问 options.factors：缓存（缓存到哪天、同时来的共用一次）由它自己定，这里不留，免得除权以后还用旧因子。
 * 实时：前复权以订阅时的最新因子为准；订阅期间又除权了（盘中不会发生，除权在开盘前生效），重订一次就对。
 */
export function withAdjustment(feed: ServedFeed, options: AdjustOptions): ServedFeed {
  const factorsOf = options.factors

  const raw = (request: BarsRequest): BarsRequest => {
    const { adjust: _adjust, ...rest } = request
    return rest
  }

  /** 日线与日内：取不复权的，整根乘当天的因子。 */
  const daily: ServedFeed = {
    getBars: async (request) => {
      const [bars, factors] = await Promise.all([feed.getBars(raw(request)), factorsOf(request.symbol, request.signal)])
      return adjustBars(bars, factors, request.adjust ?? 'none')
    },
    subscribeBars: (request, onBar, onStatus, onResetCacheNeeded) =>
      subscribeAdjusted(feed, factorsOf, request, onBar, onStatus, onResetCacheNeeded),
  }
  // 跨天的周期：从复权好的日线按桶合（日线是唯一的底，见 resample-feed.ts 的 pickBase）。
  const multiDay = withResample(daily, { native: () => ['D'] })

  const pick = (interval: string) => (spansDays(interval) ? multiDay : daily)

  return {
    ...feed,
    getBars(request) {
      if (!request.adjust || request.adjust === 'none') return feed.getBars(raw(request))
      return pick(request.interval).getBars(request)
    },
    subscribeBars(request, onBar, onStatus, onResetCacheNeeded) {
      const { adjust, ...plain } = request
      if (!adjust || adjust === 'none') return feed.subscribeBars(plain, onBar, onStatus, onResetCacheNeeded)
      return pick(request.interval).subscribeBars(request, onBar, onStatus, onResetCacheNeeded)
    },
  }
}

/** 实时柱：先订阅不复权的（因子到之前的排着），因子到了按序放出。取因子失败就报未连接，不推没复权的柱冒充复权的。 */
function subscribeAdjusted(
  feed: ServedFeed,
  factorsOf: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>,
  request: { symbol: string; interval: string; adjust?: Adjust },
  onBar: (bar: Bar) => void,
  onStatus?: ServedStatusListener,
  onResetCacheNeeded?: () => void,
): () => void {
  const adjust = request.adjust ?? 'none'
  const abort = new AbortController()
  let factors: readonly AdjustFactor[] | null = null
  let failed = false
  const queue: Bar[] = []
  const emit = (bar: Bar) => onBar(adjustBars([bar], factors!, adjust)[0])
  const unsubscribe = feed.subscribeBars(
    { symbol: request.symbol, interval: request.interval },
    (bar) => {
      if (factors) emit(bar)
      else if (!failed) queue.push(bar)
    },
    (live, message) => {
      if (!failed) onStatus?.(live, message)
    },
    onResetCacheNeeded,
  )
  factorsOf(request.symbol, abort.signal).then(
    (loaded) => {
      if (abort.signal.aborted) return
      factors = loaded
      for (const bar of queue.splice(0)) emit(bar)
    },
    (error: unknown) => {
      if (abort.signal.aborted) return
      failed = true
      queue.length = 0
      onStatus?.(
        false,
        /*i18n*/ {
          id: 'market.adjust.factorsFailed',
          message: '复权因子没取到：{reason}',
          values: { reason: errorText(error) },
        },
      )
    },
  )
  return () => {
    abort.abort()
    unsubscribe()
  }
}
