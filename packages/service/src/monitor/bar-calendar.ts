// SPDX-License-Identifier: AGPL-3.0-only
// 一根 K 线什么时候收盘、它后面按交易日历下一根该在什么时候开（#1991）。提醒的判定靠它分清「休市」与「该来的没来」。

import { venueById } from '@katanaview/market/catalog'
import { parseFrame } from '@katanaview/market/frames'
import { bucketEnd, bucketRule, bucketStart } from '@katanaview/market/resample'
import { isTradingDay, localClock } from '@katanaview/market/rules'

const DAY = 86_400_000
const MINUTE = 60_000
/** 沪深京 15:00 收盘（各交易所交易规则），北京时间是 UTC+8；多等 5 分钟让数据源把收盘价落定（起步值）。 */
const CN_CLOSE = 7 * 3_600_000 + 5 * MINUTE

type Hours = { timeZone: string; calendar?: string; spans: readonly { from: string; to: string }[] }
/** 纽约证交所、纳斯达克的正常交易时段（nyse.com/markets/hours-calendars）。盘前盘后不一定每分钟有成交，不要求有；节假日没有日历，按周一至周五算。 */
const US: Hours = { timeZone: 'America/New_York', spans: [{ from: '09:30', to: '16:00' }] }
const US_VENUES = new Set(['XNAS', 'XNYS', 'ARCX', 'XASE', 'BATS'])

/** 有的数据源用短代码。 */
const ALIAS: Readonly<Record<string, string>> = { SH: 'XSHG', SZ: 'XSHE', BJ: 'BJSE' }

/** 场所的连续交易时段：always 是全天都开（加密），null 是不知道。 */
function hoursOf(symbol: string): Hours | 'always' | null {
  const id = symbol.slice(symbol.lastIndexOf('.') + 1).toUpperCase()
  if (US_VENUES.has(id)) return US
  const venue = venueById(ALIAS[id] ?? id)
  const rules = venue?.rules
  if (!rules) return venue?.classes.includes('crypto') ? 'always' : null
  // 集合竞价那几分钟不一定有 K 线：只要求连续竞价的。
  const spans = rules.sessions.filter((span) => span.phase === 'continuous')
  return { timeZone: rules.timeZone, ...(rules.calendar ? { calendar: rules.calendar } : {}), spans }
}

const minutes = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))

/** 从 time 起（含）第一个开着市的时刻。 */
function nextOpen(time: number, hours: Hours): number {
  let at = time
  // 最长的休市（春节、国庆）十来天；每轮至少跨到下一段或下一天。
  for (let round = 0; round < 200; round++) {
    const { date, clock } = localClock(at, hours.timeZone)
    const now = minutes(clock)
    if (isTradingDay(date, hours.calendar))
      for (const span of hours.spans) {
        if (now >= minutes(span.from) && now < minutes(span.to)) return at
        if (now < minutes(span.from)) return Math.floor(at / MINUTE) * MINUTE + (minutes(span.from) - now) * MINUTE
      }
    at = Math.floor(at / MINUTE) * MINUTE + (24 * 60 - now) * MINUTE
  }
  return at
}

export type BarCalendar = {
  /** 这一根（开盘时刻）什么时候收盘。 */
  end: (time: number) => number
  /** 这一根后面，按交易日历下一根该在什么时候开。 */
  next: (time: number) => number
  /** 这时候开不开市。 */
  openAt: (time: number) => boolean
  /** 知不知道它什么时候开市；不知道的不拿日历说它缺 K 线、没动静。 */
  known: boolean
}

/** 认不得的周期是 null。 */
export function barCalendar(symbol: string, interval: string): BarCalendar | null {
  const frame = parseFrame(interval)
  if (!frame) return null
  const rule = bucketRule(frame)
  const over = (time: number) => bucketEnd(time, rule)
  const hours = hoursOf(symbol)
  if (hours === null || hours === 'always') return { end: over, next: over, openAt: () => true, known: hours !== null }
  const openAt = (time: number) => nextOpen(time, hours) === time

  if (rule.kind === 'intraday')
    return { end: over, next: (time) => bucketStart(nextOpen(over(time), hours), rule), openAt, known: true }
  const trades = (from: number, to: number) => {
    for (let day = from; day < to; day += DAY)
      if (isTradingDay(new Date(day).toISOString().slice(0, 10), hours.calendar)) return true
    return false
  }
  const next = (time: number) => {
    let at = over(time)
    for (let round = 0; round < 40 && !trades(at, over(at)); round++) at = over(at)
    return at
  }
  // A 股的日线、周线按交易所收盘算，不等到 UTC 换日（北京时间早上 8 点）；周线到周五收盘。
  const cn = hours.calendar === 'cn'
  if (cn && frame.unit === 'D') return { end: (time) => over(time) - DAY + CN_CLOSE, next, openAt, known: true }
  if (cn && frame.unit === 'W') return { end: (time) => over(time) - 3 * DAY + CN_CLOSE, next, openAt, known: true }
  return { end: over, next, openAt, known: true }
}
