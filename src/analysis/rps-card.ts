// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'

// RPS 强度悬停卡（#2674，复盘吧 Z96「悬停行出分时与日 K 卡」）的纯函数：当日分时折线的几何、昨收基准、日 K 的蜡烛。
// A 股的时段是写死的：9:30–11:30、13:00–15:00，共 240 分钟（沪深交易所的连续竞价时段），横轴固定一天，线只画到最后一根。
// 时刻按北京时间（UTC+8，中国不用夏令时）换算，不经显示时区：卡里看的是交易所的那一天。

/** 卡里的日 K 根数。依据：用户在 #2674 的派活里定的「近 60 日日 K」。 */
export const CARD_DAILY_BARS = 60
/** 取 1 分钟 K 线时多取多少根：一天 240 根加集合竞价与边界（同多股分时的 SLACK 60，起步值，待定，测量票 #2242）。 */
export const CARD_MINUTE_BARS = 240 + 60

const SESSION_MINUTES = 240
const MORNING_OPEN = 9 * 60 + 30
const MORNING_CLOSE = 11 * 60 + 30
const AFTERNOON_OPEN = 13 * 60
const BEIJING_OFFSET_MIN = 8 * 60

/** 北京时间的日期（YYYY-MM-DD）。 */
export const beijingDate = (time: number): string =>
  new Date(time + BEIJING_OFFSET_MIN * 60_000).toISOString().slice(0, 10)

/** 这一根落在 240 分钟横轴的第几分钟（0..240）；不在交易时段里（集合竞价 9:15–9:25 等）是 null。 */
export function sessionMinute(time: number): number | null {
  const minute = (Math.floor(time / 60_000) + BEIJING_OFFSET_MIN) % 1440
  if (minute >= MORNING_OPEN && minute <= MORNING_CLOSE) return minute - MORNING_OPEN
  if (minute >= AFTERNOON_OPEN && minute <= AFTERNOON_OPEN + 120) return 120 + (minute - AFTERNOON_OPEN)
  return null
}

/**
 * 一个交易日（北京时间）的最后一毫秒：悬停卡取 K 线时的 end（#2678 评审：复盘往日时不取那天之后的行情）。
 */
export const dayEnd = (date: string): number => Date.parse(`${date}T23:59:59.999+08:00`)

/** 只留那天及以前的 K 线（数据源没照 end 截时的兜底）；date 为 null 是不限。 */
export const barsUpTo = <T extends { time: number }>(bars: readonly T[], date: string | null): T[] =>
  date === null ? [...bars] : bars.filter((bar) => beijingDate(bar.time) <= date)

// M1 柱记的是开盘时刻，收盘点要落在这一分钟的终点。
export function minuteCloses(minutes: readonly Bar[], daily: readonly Bar[], date: string) {
  const today = minutes.flatMap((bar) => {
    const time = bar.time + 60_000
    const minute = sessionMinute(time)
    return minute !== null && beijingDate(time) === date ? [{ time, minute, bar }] : []
  })
  const reference =
    today.find(({ bar }) => bar.prevClose && bar.prevClose > 0)?.bar.prevClose ??
    daily.find((bar) => beijingDate(bar.time) === date)?.prevClose
  const price =
    reference && reference > 0 ? reference : daily.filter((bar) => beijingDate(bar.time) < date).at(-1)?.close
  return { today, prevClose: price && price > 0 && Number.isFinite(price) ? price : null }
}

export type IntradayShape = {
  /** SVG polyline 的 points；没有分时是空串。 */
  line: string
  baseline: number
  tone: 'up' | 'down' | 'flat'
  /** 分时是哪一天（北京时间）；没有分时是 null。 */
  date: string | null
  last: number | null
  /** 相对昨收的涨跌幅（百分数）；没有昨收是 null。 */
  change: number | null
}

/**
 * 某一天的分时：day 给了就画那一天（复盘往日，表的终点日），没给取 1 分钟 K 线里最后一根所在的那一天（北京时间）；按收盘画折线，
 * 基准优先用当日交易所昨收。那天一根分时都没有（数据源只留近几天的 1 分钟线）是空的，不拿别的日子顶。
 * 纵轴围绕基准对称（照多股分时的画法），上下各留一点；没有昨收时用那天第一根的开盘当基准，不算涨跌幅。
 */
export function intradayShape(
  minutes: readonly Bar[],
  daily: readonly Bar[],
  width: number,
  height: number,
  day: string | null = null,
): IntradayShape {
  const empty: IntradayShape = { line: '', baseline: height / 2, tone: 'flat', date: null, last: null, change: null }
  const last = minutes.at(-1)
  if (!last && day === null) return empty
  const date = day ?? beijingDate(last!.time)
  const { today, prevClose } = minuteCloses(minutes, daily, date)
  if (today.length === 0) return empty
  const base = prevClose ?? today[0]!.bar.open
  const span = Math.max(...today.map(({ bar }) => Math.abs(bar.close - base)), base * 0.002) * 1.1
  const y = (price: number) => height / 2 - ((price - base) / span) * (height / 2)
  const line = today
    .map(({ bar, minute }) => `${((minute / SESSION_MINUTES) * width).toFixed(1)},${y(bar.close).toFixed(1)}`)
    .join(' ')
  const close = today.at(-1)?.bar.close ?? null
  const change = prevClose !== null && close !== null ? (close / prevClose - 1) * 100 : null
  return {
    line,
    baseline: height / 2,
    tone: change === null || change === 0 ? 'flat' : change > 0 ? 'up' : 'down',
    date,
    last: close,
    change,
  }
}

/** 日 K → 卡里的蜡烛（最近 CARD_DAILY_BARS 根，带北京日期给读屏）。 */
export const cardCandles = (daily: readonly Bar[]) =>
  daily.slice(-CARD_DAILY_BARS).map((bar) => ({
    open: bar.open,
    high: bar.high,
    low: bar.low,
    close: bar.close,
    volume: bar.volume,
    time: beijingDate(bar.time),
  }))
