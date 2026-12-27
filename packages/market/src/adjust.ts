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
  return convertBars(bars, factors, 'none', adjust)
}

// 三种口径互转与 PIT：asOf 那一刻只认生效日 ≤ asOf 的因子，前复权以 asOf 当天的累计因子为基准。

/** asOf 那一刻已经生效的因子（生效日 ≤ asOf）。factors 按时间从早到晚。 */
export function factorsAsOf(factors: readonly AdjustFactor[], asOf: number): AdjustFactor[] {
  return factors.filter((item) => item.time <= asOf)
}

/** 最近一次生效的因子（asOf 那一刻已知的最后一项）；没有就是 null。界面标注「因子日期」用它。 */
export function latestFactor(factors: readonly AdjustFactor[], asOf = Infinity): AdjustFactor | null {
  let latest: AdjustFactor | null = null
  for (const item of factors) if (item.time <= asOf && item.factor !== 1) latest = item
  return latest
}

/** time 那根柱从不复权价换到 adjust 口径要乘的数（asOf 见 factorsAsOf）。 */
export function adjustRatio(factors: readonly AdjustFactor[], time: number, adjust: Adjust, asOf = Infinity): number {
  if (adjust === 'none') return 1
  const known = asOf === Infinity ? factors : factorsAsOf(factors, asOf)
  if (known.length === 0 || time > asOf) return 1
  const cum = factorAt(known, time)
  return adjust === 'forward' ? cum / known[known.length - 1].factor : cum
}

/**
 * 一天之内的柱在三种口径之间互转（不复权 / 前复权 / 后复权）：先除掉 from 口径的比例回到不复权，再乘 to 口径的。
 * asOf（毫秒）给了就按 PIT 算：只用那一刻已生效的因子，asOf 之后的柱不调（那时还没有这些柱）。量不调。
 */
export function convertBars(
  bars: readonly Bar[],
  factors: readonly AdjustFactor[],
  from: Adjust,
  to: Adjust,
  asOf = Infinity,
): Bar[] {
  if (from === to || factors.length === 0) return [...bars]
  return bars.map((bar) => {
    const ratio = adjustRatio(factors, bar.time, to, asOf) / adjustRatio(factors, bar.time, from, asOf)
    if (ratio === 1) return bar
    return {
      ...bar,
      open: bar.open * ratio,
      high: bar.high * ratio,
      low: bar.low * ratio,
      close: bar.close * ratio,
      ...(bar.referenceClose === undefined ? {} : { referenceClose: bar.referenceClose * ratio }),
    }
  })
}

/**
 * 基金（ETF、LOF）的一次权益事件，日期都是交易所当地的 'YYYY-MM-DD'：
 * - cash：每份派现（元），exDate 是除息日；
 * - split：份额拆分 / 折算「1:split」（每 1 份变 split 份，折算 1:0.2803 是 0.2803），exDate 是拆分折算日，
 *   新价从折算日之后的第一个交易日起（2022-08-26 折算的 510500，08-26 还是旧价、08-29 起是新价；2026-12-05 读腾讯不复权日线）。
 */
export type FundEvent = { exDate: string; cash?: number; split?: number }

const DAY_MS = 86_400_000
const dayTime = (date: string) => Date.parse(`${date}T00:00:00Z`)

/**
 * 基金的后复权因子（比例口径，跟股票的一样，见文件头）：派现一次的比例 = 前收 ÷（前收 − 每份派现）（交易所的除息参考价）；
 * 拆分 / 折算一次的比例 = split（参考价 = 前收 ÷ split）。前收取生效日之前最后一根不复权日线的收盘价；
 * 上市之前的事件（前面没有柱）调不到任何一根，跳过。同一天的几件事连乘。closes 是不复权日线，时间按从早到晚。
 */
export function fundFactors(
  events: readonly FundEvent[],
  closes: readonly Pick<Bar, 'time' | 'close'>[],
): AdjustFactor[] {
  const ratios = new Map<number, number>()
  for (const event of events) {
    // 拆分在折算日之后生效：生效时刻记成折算日的下一天零点，折算日那根还是旧因子，之后（不管隔了几天停牌）的柱都是新因子。
    const time = event.split !== undefined ? dayTime(event.exDate) + DAY_MS : dayTime(event.exDate)
    let ratio = 1
    if (event.split !== undefined) {
      if (!(event.split > 0)) throw new Error(`split ratio must be positive: ${event.exDate}`)
      ratio *= event.split
    }
    if (event.cash) {
      const prev = lastBefore(closes, time)
      if (!prev) continue
      if (!(prev.close > event.cash)) throw new Error(`cash ${event.cash} not below previous close on ${event.exDate}`)
      ratio *= exRightsRatio({ prevClose: prev.close, cash: event.cash })
    } else if (!lastBefore(closes, time)) continue
    ratios.set(time, (ratios.get(time) ?? 1) * ratio)
  }
  let cum = 1
  return [...ratios]
    .sort(([a], [b]) => a - b)
    .map(([time, ratio]) => {
      cum *= ratio
      return { time, factor: cum }
    })
}

/** time 之前（不含）最后一根。closes 按时间从早到晚。 */
function lastBefore<T extends { time: number }>(closes: readonly T[], time: number): T | null {
  let low = 0
  let high = closes.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (closes[mid].time < time) low = mid + 1
    else high = mid
  }
  return low === 0 ? null : closes[low - 1]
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
  const book = factorBook(options.factors)
  // 复权的请求取到的因子也放进簿里，之后不复权的请求直接用。
  const factorsOf = async (symbol: string, signal: AbortSignal) => {
    const factors = await options.factors(symbol, signal)
    book.seed(symbol, factors)
    return factors
  }

  /** 不复权：柱先原样给；这一批里有一字板、因子已经取到就带上参考昨收，没取到后台去取（取到了通知重取）。 */
  const referenced = async (request: BarsRequest): Promise<Bar[]> => {
    const { adjust: _adjust, ...plain } = request
    const bars = await feed.getBars(plain)
    if (spansDays(request.interval) || !bars.some((bar) => bar.referenceClose === undefined && isFlatBar(bar)))
      return bars
    const factors = book.peek(request.symbol)
    if (factors) return stampReference(bars, factors)
    book.warm(request.symbol)
    return bars
  }

  const raw = (request: BarsRequest): BarsRequest => {
    const { adjust: _adjust, ...rest } = request
    return rest
  }

  /** 日线与日内：取不复权的，整根乘当天的因子。 */
  const daily: ServedFeed = {
    getBars: async (request) => {
      const [bars, factors] = await Promise.all([feed.getBars(raw(request)), factorsOf(request.symbol, request.signal)])
      return adjustBars(
        spansDays(request.interval) ? bars : stampReference(bars, factors),
        factors,
        request.adjust ?? 'none',
      )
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
      if (!request.adjust || request.adjust === 'none') return referenced(request)
      return pick(request.interval).getBars(request)
    },
    subscribeBars(request, onBar, onStatus, onResetCacheNeeded) {
      const { adjust, ...plain } = request
      if (!adjust || adjust === 'none') {
        const unwatch = onResetCacheNeeded ? book.watch(request.symbol, onResetCacheNeeded) : () => {}
        const stop = feed.subscribeBars(plain, onBar, onStatus, onResetCacheNeeded)
        return () => {
          unwatch()
          stop()
        }
      }
      return pick(request.interval).subscribeBars(request, onBar, onStatus, onResetCacheNeeded)
    },
  }
}

const isFlatBar = (bar: Bar) => bar.open === bar.high && bar.high === bar.low && bar.low === bar.close

/**
 * 给一字板（开高低收同价，涨停、跌停封死）写参考昨收 referenceClose：前一个交易日的收盘 ÷ 当天的除权除息比例（交易所口径的参考价；
 * 没有除权的日子比例是 1）。前一个交易日不在这一批里的不写，已经带着的（今天的，来自行情报价）不动，不是一字板的不写。
 * 往日的参考价靠它；图表拿不到参考价画中性色，不退回去跟原始的上一根比（除权日会画反）。
 */
export function stampReference(bars: readonly Bar[], factors: readonly AdjustFactor[]): Bar[] {
  if (factors.length === 0) return [...bars]
  return bars.map((bar, index) => {
    if (bar.referenceClose !== undefined || !isFlatBar(bar)) return bar
    const start = bar.time - (((bar.time % DAY_MS) + DAY_MS) % DAY_MS)
    const ratio = factorAt(factors, start) / factorAt(factors, start - 1)
    let before = index - 1
    while (before >= 0 && bars[before].time >= start) before--
    return before < 0 ? bar : { ...bar, referenceClose: bars[before].close / ratio }
  })
}

const FACTOR_TTL_MS = 6 * 3_600_000
const FACTOR_RETRY_MS = 60_000

/**
 * 不复权的柱要写参考昨收时用的因子：每只票只取一次、缓存（前复权、后复权取过的也放进来直接用），在后台取，绝不挡行情出图；
 * 取到后通知这只票订阅着的图重取历史（onResetCacheNeeded），重取时就带上颜色；没取到之前、取失败、被限流都不写（图上中性色），
 * 失败后一分钟内不再问。
 */
function factorBook(factorsOf: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>) {
  const known = new Map<string, { factors: readonly AdjustFactor[]; at: number }>()
  const loading = new Set<string>()
  const failed = new Map<string, number>()
  const watchers = new Map<string, Set<() => void>>()
  const fresh = (symbol: string) => {
    const found = known.get(symbol)
    return found && Date.now() - found.at < FACTOR_TTL_MS ? found.factors : null
  }
  return {
    peek: fresh,
    seed: (symbol: string, factors: readonly AdjustFactor[]) => known.set(symbol, { factors, at: Date.now() }),
    /** 没有就去后台取（已经在取、或一分钟内失败过就不取）。 */
    warm(symbol: string) {
      if (fresh(symbol) || loading.has(symbol) || Date.now() - (failed.get(symbol) ?? -Infinity) < FACTOR_RETRY_MS)
        return
      loading.add(symbol)
      factorsOf(symbol, new AbortController().signal).then(
        (factors) => {
          loading.delete(symbol)
          known.set(symbol, { factors, at: Date.now() })
          for (const notify of watchers.get(symbol) ?? []) notify()
        },
        () => {
          loading.delete(symbol)
          failed.set(symbol, Date.now())
        },
      )
    },
    watch(symbol: string, notify: () => void) {
      const set = watchers.get(symbol) ?? new Set()
      set.add(notify)
      watchers.set(symbol, set)
      return () => set.delete(notify)
    },
  }
}

/** 实时柱：先订阅不复权的（因子到之前的排着），因子到了按序放出。取因子失败就报未连接，不推没复权的柱冒充复权的。 */
function subscribeAdjusted(
  feed: ServedFeed,
  factorsOf: (symbol: string, signal: AbortSignal) => Promise<readonly AdjustFactor[]>,
  request: { symbol: string; interval: string; adjust?: Adjust },
  onBar: (bar: Bar, backfill?: boolean) => void,
  onStatus?: ServedStatusListener,
  onResetCacheNeeded?: () => void,
): () => void {
  const adjust = request.adjust ?? 'none'
  const abort = new AbortController()
  let factors: readonly AdjustFactor[] | null = null
  let failed = false
  const queue: [Bar, boolean | undefined][] = []
  const emit = (bar: Bar, backfill?: boolean) => onBar(adjustBars([bar], factors!, adjust)[0], backfill)
  const unsubscribe = feed.subscribeBars(
    { symbol: request.symbol, interval: request.interval },
    (bar, backfill) => {
      if (factors) emit(bar, backfill)
      else if (!failed) queue.push([bar, backfill])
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
      for (const item of queue.splice(0)) emit(...item)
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
