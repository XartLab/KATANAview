// SPDX-License-Identifier: AGPL-3.0-only
import {
  computeKeyLevels,
  nearbyLevels,
  type Bar,
  type KeyLevel,
  type KeyLevelGroup,
  type NearbyLevel,
} from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'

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
// 封板真假照 TSP 的做法（操作说明书 616–621 页，2026-11-20 对照表里记的出处；原页细节待核对）：现价在涨停价上还不够，
// 要看卖盘：涨停价上（或更低的价位）还有卖单，就是没封死（炸板风险）；卖盘清空、买一在涨停价上有量，才是封死，封单量就是买一的量。
// 跌停对称（卖一在跌停价上的量是封单）。数量的单位照数据源（A 股是股）；封单额 = 价 × 量，元。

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

export type Seal =
  /** 不在涨停价也不在跌停价。 */
  | { state: 'none' }
  /** 封死：side 是 up（涨停）或 down（跌停），qty 是封单量，amount 是封单额（元）。 */
  | { state: 'sealed'; side: 'up' | 'down'; price: number; qty: number; amount: number }
  /** 现价在涨停价（跌停价）上，但对面还有挂单没清：没封死，qty 是对面在板价或更优价位上的挂单量。 */
  | { state: 'open'; side: 'up' | 'down'; price: number; qty: number }
  /** 现价在板上，盘口里看不到封单（对面清了、板价上也没有量）：不下结论。 */
  | { state: 'unknown'; side: 'up' | 'down' }

const near = (a: number, b: number, tick: number) => Math.abs(a - b) < tick / 2

export function sealOf(
  last: number,
  limit: { up: number; down: number } | undefined,
  book: Book,
  tickSize: number,
): Seal {
  if (!limit) return { state: 'none' }
  const side = near(last, limit.up, tickSize) ? 'up' : near(last, limit.down, tickSize) ? 'down' : null
  if (!side) return { state: 'none' }
  const price = side === 'up' ? limit.up : limit.down
  // 涨停时对面是卖盘：卖单在涨停价上或更低的价位还有挂单，说明没封死；跌停对称。
  const opposite = (side === 'up' ? book.asks : book.bids).filter((level) =>
    side === 'up' ? level.price <= price + tickSize / 2 : level.price >= price - tickSize / 2,
  )
  if (opposite.length > 0)
    return { state: 'open', side, price, qty: opposite.reduce((sum, level) => sum + level.amount, 0) }
  const own = (side === 'up' ? book.bids : book.asks).find((level) => near(level.price, price, tickSize))
  if (!own) return { state: 'unknown', side }
  return { state: 'sealed', side, price, qty: own.amount, amount: own.amount * price }
}

// ---- A 股股票（#2168）----

export const ASHARE_VENUES: readonly string[] = ['XSHG', 'XSHE', 'BJSE']

/**
 * A 股股票：板块只有股票有（服务端 symbols.ts 的 toInstrument，ETF、指数不给）。关键统计读的全市场快照 cn.snapshot 只含股票
 * （datasets.ts），财务也只对股票有意义，所以这两块只给股票；ETF、指数照别的市场归进底部那行灰字（尚未支持），也不去取快照。
 */
export const isAshareStock = (instrument: Pick<Instrument, 'venue' | 'board'>): boolean =>
  ASHARE_VENUES.includes(instrument.venue) && instrument.board !== undefined

/** 品种详情里没有数据源、不画的块（#2357）：次序就是底部那行灰字里的次序。 */
export type UnsourcedBlock = 'news' | 'stats' | 'depth'

/** 新闻一节对这个品种的情况：covered 是有新闻源能取；no-market 是这个市场的品种新闻服务本来就不覆盖；no-provider 是没装新闻包或没起新闻服务。 */
export type NewsCoverage = 'covered' | 'no-market' | 'no-provider'

/**
 * 这个品种上缺数据源的块，分成两类（NoSourceLine 两类写法不同），各自保持上面的次序：
 * - unsupported：哪个数据源都补不上。新闻不覆盖这个市场的品种（模拟行情、OKX 这类）；非 A 股股票的关键统计（要基本面数据）。
 * - connectable：配一个源就能补上。没装新闻包或没起新闻服务时的新闻；A 股数据源没有盘口时的五档。
 * 财务（#2756）、A 股股票的关键统计（全市场快照）都有数据源，照常画在面板里，不进这里。
 */
export function unsourcedBlocks({
  stock,
  ashare,
  depthSupported,
  news,
}: {
  stock: boolean
  ashare: boolean
  depthSupported: boolean
  news: NewsCoverage
}): { unsupported: UnsourcedBlock[]; connectable: UnsourcedBlock[] } {
  return {
    unsupported: [...(news === 'no-market' ? ['news' as const] : []), ...(stock ? [] : ['stats' as const])],
    connectable: [
      ...(news === 'no-provider' ? ['news' as const] : []),
      ...(ashare && !depthSupported ? ['depth' as const] : []),
    ],
  }
}

// ---- 关键价位（#2572，TSP 对齐表 K01、K03、K05、K07、K08、K11、K13）----
// 算法在图表包的 computeKeyLevels（改写自 TSP 的 levels.py）；这里加 A 股特有的一组「涨跌停价」（图表包不知道品种的涨跌幅规则），
// 然后取现价两侧最近的各 3 条（TSP 价位提醒窗里「推荐价位」的取法）。点一条就用它的价建告警（走现有告警，不另开一套）。

export type DetailLevelGroup = KeyLevelGroup | 'limit'
export type DetailLevel = Omit<KeyLevel, 'group'> & { group: DetailLevelGroup }
export type NearbyDetailLevel = NearbyLevel<DetailLevel>

/** 每一侧列几条：对齐卡定的 3。 */
export const LEVELS_PER_SIDE = 3

/**
 * 现价两侧最近的关键价位。last 是现价（没有现价用最后一根日 K 的收盘）；limit 是今天的涨停价与跌停价（A 股，有昨收与规则才有）；
 * precision 是品种的价格小数位（最少取两位，同 TSP 取到分）。没有日 K、也没有现价是 null。
 * 涨跌停价排在最前，同价时它的名字留下（比如涨停价正好是整数关口）。
 */
export function keyLevelsAround(
  bars: readonly Bar[],
  last: number | null | undefined,
  limit: { up: number; down: number } | undefined,
  precision: number,
): { price: number; above: NearbyDetailLevel[]; below: NearbyDetailLevel[] } | null {
  const price = last !== undefined && last !== null && Number.isFinite(last) ? last : bars.at(-1)?.close
  if (price === undefined || !Number.isFinite(price) || price <= 0 || bars.length === 0) return null
  const digits = Math.max(2, precision)
  const levels: DetailLevel[] = []
  if (limit)
    for (const [id, label, value] of [
      ['limit-up', 'Limit up', limit.up],
      ['limit-down', 'Limit down', limit.down],
    ] as const)
      if (Number.isFinite(value) && value > 0)
        levels.push({
          group: 'limit',
          id,
          label,
          value,
          side: value > price ? 'resistance' : value < price ? 'support' : 'neutral',
          strength: 'strong',
        })
  levels.push(...Object.values(computeKeyLevels(bars, { precision: digits })).flat())
  return { price, ...nearbyLevels(levels, price, LEVELS_PER_SIDE, digits) }
}
