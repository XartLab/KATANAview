// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import { sealVerdict, type SealVerdict } from '@katanaview/market/cn-seal'

// 品种详情（#1730）的纯逻辑：由日 K 算成交量对均量、各段绩效，由 24 小时行情算涨跌额。
// 参照 TradingView 自选下方的详情区（2026-11-10 读自 cn.tradingview.com 的 Watchlist，AAPL）：成交量对 Avg. volume (30D) 的横条、
// 一排绩效格。绩效格的区间与计算口径 TradingView 页上没写，下面是我们自己定的（见各函数的注释），待用户验收。

const DAY = 24 * 60 * 60 * 1000

/** 均量看几个交易日：照 TradingView 的 Avg. volume (30D)。 */
export const AVERAGE_DAYS = 30
/** 日 K 要取多少根：一年（加密 365 根，A 股约 250 根）再留一点余量，算 1 年绩效要一根一年前的。 */
export const DAILY_BARS = 400

export type Period = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y'
/** 绩效格从左到右的次序：由短到长，YTD 排在 6 个月后面（照 TradingView 各区间按长度排）。 */
export const PERIODS: readonly Period[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y']

/** 涨跌额：由最新价和 24 小时涨跌幅倒推（昨收 = 最新价 ÷ (1 + 涨跌幅)）；两者对不上（涨跌幅 ≤ -100%）是 null。 */
export function priceChange(last: number, changePercent: number): number | null {
  const base = 1 + changePercent / 100
  if (!Number.isFinite(last) || !Number.isFinite(base) || base <= 0) return null
  return last - last / base
}

export type VolumeBar = {
  /** 最新一根日 K 的成交量。 */
  volume: number
  /** 它之前 30 根的平均成交量。 */
  average: number
  /** 最新一根收盘不低于开盘：横条着涨色，否则跌色。 */
  up: boolean
}

/**
 * 成交量对近 30 日均量。均量取最新一根之前的 30 根（不含它自己，当天的量没走完，掺进去会把均量拉低）；
 * 不足 30 根、均量为 0 是 null（写「无数据」，不拿更短的窗口凑）。
 */
export function volumeVersusAverage(bars: readonly Bar[]): VolumeBar | null {
  const last = bars.at(-1)
  if (!last || bars.length <= AVERAGE_DAYS) return null
  const window = bars.slice(-AVERAGE_DAYS - 1, -1)
  const average = window.reduce((sum, bar) => sum + bar.volume, 0) / AVERAGE_DAYS
  if (!Number.isFinite(average) || average <= 0 || !Number.isFinite(last.volume)) return null
  return { volume: last.volume, average, up: last.close >= last.open }
}

export type PriceRange = { low: number; high: number }
/** 52 周按日历算：最新一根往前 364 天之内的日 K（加密天天有、A 股只有交易日，都落在同一个窗口里）。 */
const YEAR_DAYS = 364

/**
 * 价格区间（#2468，照 TradingView 品种详情的「当日价格范围」「52 周范围」，2026-11-30 读）：当日 = 最新一根日 K 的高低；
 * 52 周 = 最新一根往前 364 天之内各根的最高与最低。没有日 K 是 null；高低不是数、或高低于低的那一根不算。
 */
export function priceRanges(bars: readonly Bar[]): { day: PriceRange; year: PriceRange } | null {
  const sane = bars.filter((bar) => Number.isFinite(bar.high) && Number.isFinite(bar.low) && bar.high >= bar.low)
  const last = sane.at(-1)
  if (!last) return null
  const window = sane.filter((bar) => bar.time >= last.time - YEAR_DAYS * DAY)
  return {
    day: { low: last.low, high: last.high },
    year: { low: Math.min(...window.map((bar) => bar.low)), high: Math.max(...window.map((bar) => bar.high)) },
  }
}

const startOfDay = (time: number) => Math.floor(time / DAY) * DAY

/** 一个绩效区间的起点（毫秒）：之前最后一根收盘价就是基准。日历按 UTC 算（交易所当地日历待核对，只在跨年、跨月的那一天可能差一根）。 */
function anchorOf(period: Period, now: number): number {
  const date = new Date(now)
  const back = (months: number) => {
    const from = new Date(now)
    from.setUTCMonth(date.getUTCMonth() - months)
    return from.getTime()
  }
  switch (period) {
    case '1W':
      return now - 7 * DAY
    case '1M':
      return back(1)
    case '3M':
      return back(3)
    case '6M':
      return back(6)
    case 'YTD':
      return Date.UTC(date.getUTCFullYear(), 0, 1)
    case '1Y':
      return back(12)
  }
}

/**
 * 各区间的涨跌幅（百分数）：最新价对「区间起点那天之前最后一根日 K 的收盘价」。起点之前没有日 K（历史没取到那么早）的区间是 null，
 * 界面写「—」，不拿第一根凑。last 是最新价（实时行情），没有就用最后一根日 K 的收盘。
 */
export function performanceOf(
  bars: readonly Bar[],
  last: number | null,
  now: number,
): Readonly<Record<Period, number | null>> {
  const latest = last ?? bars.at(-1)?.close ?? null
  const result = {} as Record<Period, number | null>
  for (const period of PERIODS) {
    result[period] = null
    if (latest === null || !Number.isFinite(latest)) continue
    const cutoff = startOfDay(anchorOf(period, now))
    let base: Bar | undefined
    for (const bar of bars) {
      if (bar.time >= cutoff) break
      base = bar
    }
    if (base && base.close > 0) result[period] = (latest / base.close - 1) * 100
  }
  return result
}

// ---- 五档与封单（#2168，TSP 的 L06 五档盘口修正、L07 封单量与封单额）----
// 盘口由数据源的 subscribeDepth 推（先整本、后增量；amount 是这一价位现在的总量，0 是没了）。这里把它收成一本，取两侧各前五档。
// 封板真假与封单量、额的口径在市场包 cn-seal.ts（#2768，照 TSP depth_service.py 的口径重写）：涨跌停池的封板盘口（服务端 seal-book.ts）与这里共用，
// 不留两份。数量的单位照数据源（A 股是股）；封单额 = 封单量 × 板价，元。

export type Level = { price: number; amount: number }
export type Book = { bids: readonly Level[]; asks: readonly Level[] }

export const BOOK_DEPTH = 5

export type BookState = { bids: Map<number, number>; asks: Map<number, number> }
export const emptyBook = (): BookState => ({ bids: new Map(), asks: new Map() })

/** 收一次盘口更新：整本先清空再填，增量按价位覆盖，0 删掉。返回新的一本（不改传进来的）。 */
export function applyDepth(
  book: BookState,
  update: { snapshot: boolean; bids: readonly Level[]; asks: readonly Level[] },
): BookState {
  const next: BookState = update.snapshot ? emptyBook() : { bids: new Map(book.bids), asks: new Map(book.asks) }
  for (const [side, levels] of [
    [next.bids, update.bids],
    [next.asks, update.asks],
  ] as const)
    for (const level of levels) {
      if (level.amount > 0) side.set(level.price, level.amount)
      else side.delete(level.price)
    }
  return next
}

/** 两侧各取最优的前几档：买盘价从高到低，卖盘价从低到高。 */
export function topOfBook(book: BookState, depth = BOOK_DEPTH): Book {
  const take = (side: Map<number, number>, sign: 1 | -1) =>
    [...side]
      .sort((a, b) => (a[0] - b[0]) * sign)
      .slice(0, depth)
      .map(([price, amount]) => ({ price, amount }))
  return { bids: take(book.bids, -1), asks: take(book.asks, 1) }
}

export type Seal = SealVerdict

/** 现价、涨跌停价与这一本五档 → 封板状态（cn-seal.ts 的 sealVerdict；没有涨跌停价是 none）。 */
export function sealOf(
  last: number,
  limit: { up: number; down: number } | undefined,
  book: Book,
  tickSize: number,
): Seal {
  const levels = (side: readonly Level[]) => side.map((level) => ({ price: level.price, qty: level.amount }))
  return sealVerdict({
    last,
    limit: limit ?? null,
    tick: tickSize,
    book: { bids: levels(book.bids), asks: levels(book.asks) },
  })
}

// ---- A 股股票（#2168）----

export const ASHARE_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

/**
 * A 股股票：板块只有股票有（服务端 symbols.ts 的 toInstrument，ETF、指数不给）。关键统计读的全市场快照 cn.snapshot 只含股票
 * （datasets.ts），财务也只对股票有意义，所以这两块只给股票；ETF、指数照别的市场写「未实装」，也不去取快照。
 */
export const isAshareStock = (instrument: Pick<Instrument, 'venue' | 'board'>): boolean =>
  ASHARE_VENUES.includes(instrument.venue) && instrument.board !== undefined
