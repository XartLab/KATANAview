// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'
import {
  isTradingDay,
  localClock,
  previousTradingDay,
  rulesFor,
  sessionOf,
  type TradingRules,
} from '@katanaview/market/rules'

// 分时的多日拼接与「看哪一天」（K16，#2671）的纯逻辑：把 1 分钟柱按交易日分段，挑出要看的 N 个交易日，算每天的昨收、
// 可见范围、集合竞价段与午休接缝。不碰图表和 DOM，单测在 intraday-days.test.ts；用到图上在 use-intraday-window.ts。
// 口径参照 tick-stock-panel 的多日分时（frontend/src/components/StockMultiDayIntradayChart.tsx、EChartsMultiDayIntraday.tsx，
// 2026-12-05 读，MIT，只搬口径不抄代码）：按交易日拼、日与日之间一条分隔、每天自己的均价线、量柱按前一分钟着色；
// 它没有的、这里加的：纵轴基准写明是哪一天的昨收、数据不够 N 日时写出只取到几日与原因、当天没走完时横轴照整天留空。

/**
 * 分时一屏看几个交易日：1、3、5、10、20（TSP 是 1 / 5 / 10 / 20，这里多一档 3）。A 股公开源只有约一天半的 1 分钟线，
 * 多的几档要接了本地通达信这类有更长分钟线的源才取得全，取不全时图头写只取到几日。
 */
export const INTRADAY_DAY_CHOICES = [1, 3, 5, 10, 20] as const
export type IntradayDays = (typeof INTRADAY_DAY_CHOICES)[number]
export const intradayDaysOf = (value: unknown): IntradayDays =>
  INTRADAY_DAY_CHOICES.find((days) => String(days) === value) ?? 1

const DAY_MS = 86_400_000
const TRADE_DATE = /^\d{4}-\d{2}-\d{2}$/
/** 设置里的交易日：YYYY-MM-DD，空串或认不出的是「最近一个交易日」（null）。 */
export const tradeDateOf = (value: unknown): string | null =>
  typeof value === 'string' && TRADE_DATE.test(value) ? value : null

/** 一个交易日在柱里的那一段：first、last 是柱的序号（都含）。 */
export type TradingDay = { date: string; first: number; last: number }

/** 柱的交易日：交易所当地日期（有规则的品种），没有规则的（加密货币）按 UTC 日，跟时段分隔线、VWAP 的日界一致。 */
export function dayKey(time: number, timeZone: string | null): string {
  return timeZone ? localClock(time, timeZone).date : new Date(time).toISOString().slice(0, 10)
}

/** 柱按交易日切段，从早到晚。柱本来就是按时间排好的。 */
export function tradingDays(bars: readonly Pick<Bar, 'time'>[], timeZone: string | null): TradingDay[] {
  const out: TradingDay[] = []
  for (let index = 0; index < bars.length; index++) {
    const date = dayKey(bars[index].time, timeZone)
    const last = out[out.length - 1]
    if (last && last.date === date) last.last = index
    else out.push({ date, first: index, last: index })
  }
  return out
}

/** 一天出几根 1 分钟柱：交易所规则里连续竞价与收盘集合竞价的分钟数（A 股 240）。没有规则的是整天 1440。 */
export function dayMinutes(rules: Pick<TradingRules, 'sessions'> | null): number {
  if (!rules) return 1440
  let total = 0
  for (const span of rules.sessions) {
    if (span.phase !== 'continuous' && span.phase !== 'close_auction') continue
    total += minutesOf(span.to) - minutesOf(span.from)
  }
  return total > 0 ? total : 1440
}
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/**
 * 看 target 那天往前共 n 个交易日，要把历史补到哪一天：再往前多一天，好拿到首日的昨收（前一交易日最后一根的收盘）。
 * 有交易所日历的按日历往回数交易日；没有日历的（加密货币，天天开）按自然日。
 */
export function loadStart(target: string, n: number, calendar: string | undefined, hasRules: boolean): string {
  let date = target
  for (let step = 0; step < n; step++)
    date = hasRules
      ? previousTradingDay(date, calendar)
      : new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10)
  return date
}

/** 挑出来要看的那几天，以及看不全时为什么。 */
export type IntradayPick =
  /** 有柱：days 是要看的那几天（从早到晚），end 是最后一天在 days 里的位置（就是 days.length - 1）。 */
  | { kind: 'ok'; days: TradingDay[] }
  /** target 那天比图上最早一天还早：取不到（原因由调用方按补历史的结果写）。first 是图上最早的一天。 */
  | { kind: 'before'; target: string; first: string }
  /** target 在图上的日子范围里，但那天没有柱（停牌、数据缺）。 */
  | { kind: 'missing'; target: string }
  /** 图上一根柱也没有。 */
  | { kind: 'empty' }

/**
 * 从切好的交易日里挑 target 那天（null 是最后一天）往前的 n 天；target 比最后一天晚的按最后一天。
 * exact（多股对比里跟着别的股票点的那天）：要的就是那一天，没有就是 missing，不拿最后一天顶。
 */
export function pickDays(days: readonly TradingDay[], n: number, target: string | null, exact = false): IntradayPick {
  if (days.length === 0) return { kind: 'empty' }
  const last = days[days.length - 1]
  const goal = target === null || (!exact && target > last.date) ? last.date : target
  if (goal < days[0].date) return { kind: 'before', target: goal, first: days[0].date }
  const end = days.findIndex((day) => day.date === goal)
  if (end < 0) return { kind: 'missing', target: goal }
  return { kind: 'ok', days: days.slice(Math.max(0, end - n + 1), end + 1) }
}

/**
 * 这只股票那天有没有成交，以它自己的日线为据（A 股日线停牌那天没有柱，同 agent-market.ts 的「停牌日」）：
 * true 有日线；false 前后都有日柱、独缺这一天；null 日线没盖到那天（停更和停牌分不出来），说不清。
 */
export function tradedOn(dailyDates: readonly string[], date: string): boolean | null {
  if (dailyDates.includes(date)) return true
  return dailyDates.some((day) => day < date) && dailyDates.some((day) => day > date) ? false : null
}

/**
 * 「那天没有柱」（pickDays 的 missing）是为什么：交易所那天本来就休市是 closed；开市而日线也没有这一天是停牌（suspended）；
 * 日线有成交、分钟线却没有是数据源缺数（gap）；没有交易所日历的（加密货币）、查不到日线的说不清（unknown）。
 * 多股对比（复盘吧 Z97，#3005）里点日 K 一根、同页所有分时换到那天，停牌的那只要写「停牌」、不画线；
 * TSP 的分时遇到没数据只写「暂无数据」（frontend/src/components/EChartsIntraday.tsx，提交 2fcd397，MIT），不分原因。
 */
export function missingDayReason(
  date: string,
  calendar: string | undefined,
  hasRules: boolean,
  traded: boolean | null,
): 'suspended' | 'gap' | 'closed' | 'unknown' {
  if (!hasRules) return 'unknown'
  if (!isTradingDay(date, calendar)) return 'closed'
  if (traded === null) return 'unknown'
  return traded ? 'gap' : 'suspended'
}

type PriceBar = Pick<Bar, 'close' | 'prevClose'>
export type DailyReference = { date: string; price: number }

// 先认柱上自带的昨收：它和柱同一个复权口径；报价里的是没复权的价，只在柱上没有时用。
function referenceOf(bars: readonly PriceBar[], day: TradingDay, quote?: DailyReference) {
  for (let i = day.first; i <= day.last; i++) {
    const price = bars[i]?.prevClose
    if (price && price > 0) return { prevClose: price, official: true }
  }
  if (quote?.date === day.date && quote.price > 0) return { prevClose: quote.price, official: true }
  return { prevClose: day.first > 0 ? (bars[day.first - 1]?.close ?? null) : null }
}

export function dayPrevClose(bars: readonly PriceBar[], day: TradingDay, quote?: DailyReference): number | null {
  return referenceOf(bars, day, quote).prevClose
}

/**
 * 要看的那几天在图上的可见范围（逻辑序号）：从首日第一根到最后一天。最后一天是图上最新的一天、还没走完（柱数不到一整天）时，
 * 横轴照整天留出空位（A 股 240 根），走势从左往右长，不贴着右边（跟 TSP、富途的分时一样，横轴是固定的一天）。
 */
export function windowRange(
  picked: readonly TradingDay[],
  barCount: number,
  minutesPerDay: number,
): { from: number; to: number } {
  const first = picked[0]
  const last = picked[picked.length - 1]
  const open = last.last === barCount - 1 && last.last - last.first + 1 < minutesPerDay
  const end = open ? last.first + minutesPerDay - 1 : last.last
  return { from: first.first - 0.5, to: end + 0.5 }
}

/** 柱序号的一段 [from, to]（都含）。 */
export type IndexSpan = readonly [number, number]

/**
 * 集合竞价的柱：落在交易所规则的开盘 / 收盘集合竞价时段里的那几段（数据源出了才有；模拟 A 股只出收盘集合竞价那三分钟）。
 * 只看 days 覆盖的柱。没有规则的品种没有集合竞价。
 */
export function auctionSpans(
  bars: readonly Pick<Bar, 'time'>[],
  days: readonly TradingDay[],
  instrument: Instrument | null,
): IndexSpan[] {
  if (!instrument || days.length === 0 || !rulesFor(instrument, bars[days[0].first].time)) return []
  const out: [number, number][] = []
  for (const day of days)
    for (let index = day.first; index <= day.last; index++) {
      const phase = sessionOf(instrument, bars[index].time)?.phase
      if (phase !== 'open_auction' && phase !== 'close_auction') continue
      const last = out[out.length - 1]
      if (last && last[1] === index - 1) last[1] = index
      else out.push([index, index])
    }
  return out
}

/**
 * 午休接缝：同一天里相邻两根柱的时间差比一根柱的周期长得多（A 股 11:29 → 13:00），后一根的序号。横轴按序号排，午休本来就压掉了，
 * 这里只给图上画一条很淡的接缝，让人知道这里少了一个半小时。阈值 30 分钟：比 1 分钟柱偶尔缺一两根（停牌几分钟、数据缺）大得多，
 * 比 A 股午休（90 分钟）小（依据：推导，rules-cn.ts 的午休 11:30–13:00）。
 */
export function breakIndices(bars: readonly Pick<Bar, 'time'>[], days: readonly TradingDay[]): number[] {
  const out: number[] = []
  for (const day of days)
    for (let index = day.first + 1; index <= day.last; index++)
      if (bars[index].time - bars[index - 1].time >= BREAK_GAP_MS) out.push(index)
  return out
}
const BREAK_GAP_MS = 30 * 60_000

/** 一天的读数：日期、那天的昨收、最后一根的收盘（还在走的那天是现价）、涨跌幅（小数；没有昨收是 null）。 */
export type DaySummary = {
  date: string
  first: number
  last: number
  prevClose: number | null
  official?: boolean
  close: number
  change: number | null
}

export function daySummaries(
  bars: readonly PriceBar[],
  days: readonly TradingDay[],
  quote?: DailyReference,
): DaySummary[] {
  return days.map((day) => {
    const reference = referenceOf(bars, day, quote)
    const { prevClose } = reference
    const close = bars[day.last].close
    return {
      ...day,
      ...reference,
      close,
      change: prevClose && prevClose > 0 ? close / prevClose - 1 : null,
    }
  })
}

/**
 * 往前 / 往后挪一个交易日（有交易所日历的按日历跳过周末与休市日，没有的按自然日）。往后挪到 latest（图上最新的一天）或更晚是 null：
 * 回到「最近一个交易日」，不把今天写死成一个日期（明天再开还是看最新的）。
 */
export function stepDate(
  date: string,
  step: -1 | 1,
  latest: string,
  calendar: string | undefined,
  hasRules: boolean,
): string | null {
  let at = Date.parse(`${date}T00:00:00Z`)
  let next: string
  do {
    at += step * DAY_MS
    next = new Date(at).toISOString().slice(0, 10)
  } while (hasRules && !isTradingDay(next, calendar))
  return step > 0 && next >= latest ? null : next
}
/** 星期几的短写（周日起）：照界面语言（zh-CN 是「周五」）。 */
export function weekdayNames(locale: string): string[] {
  const format = new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' })
  // 1970-01-04 是星期日。
  return Array.from({ length: 7 }, (_, day) => format.format(Date.UTC(1970, 0, 4 + day)))
}

/** 「12-04 周五」：月-日加星期（交易日的日期本身没有时区，按 UTC 读星期）；跟 year（图上最新一天的年份）不同年的写全年份。 */
export function shortDay(date: string, weekdays: readonly string[], year?: string): string {
  const weekday = weekdays[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? ''
  const day = year !== undefined && date.slice(0, 4) !== year ? date : date.slice(5)
  return `${day} ${weekday}`.trim()
}
