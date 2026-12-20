// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from './rules.ts'

// A 股事件日历的交易日窗口：锚定日所在周一到下周日、周视图的交易日、今天 / 明天 / 本周 / 下周的分组。只排日历，不碰事件本身；
// 事件归到交易日、顺延、分档、去重在 data-engine（ashare/events.rs）。连接器、模拟源与界面共用这份日历。

const DAY = 86_400_000
const CALENDAR = 'cn'

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 这一天之后（不含）的第一个交易日。日历里没有的年份按周一至周五算（rules.ts 的 isTradingDay）。 */
export function nextTradingDay(date: string): string {
  let at = shift(date, 1)
  while (!isTradingDay(at, CALENDAR)) at = shift(at, 1)
  return at
}

/** 这一天所在那周的周一（ISO 周，周一开头；A 股一周的交易日是周一到周五）。 */
export function weekStart(date: string): string {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  return shift(date, -((weekday + 6) % 7))
}

/**
 * 锚定日的窗口：本周一到下周日（两周）。fetchFrom 是该问上游的最早事件日：上一个交易日的第二天起，
 * 周一之前的周末、长假里的事件会顺延进本周一，得一起取；早于它的事件归不到窗口里。
 */
export function eventWindow(anchor: string): { from: string; to: string; fetchFrom: string } {
  const from = weekStart(anchor)
  return { from, to: shift(from, 13), fetchFrom: shift(previousTradingDay(from, CALENDAR), 1) }
}

/** 一周里的交易日（周一到周日里开市的那几天）。 */
export function tradingDaysOfWeek(monday: string): string[] {
  return Array.from({ length: 7 }, (_, i) => shift(monday, i)).filter((day) => isTradingDay(day, CALENDAR))
}

/** 窗口里两周各自的交易日：周视图一列一个交易日。 */
export function windowWeeks(anchor: string): { thisWeek: string[]; nextWeek: string[] } {
  const monday = weekStart(anchor)
  return { thisWeek: tradingDaysOfWeek(monday), nextWeek: tradingDaysOfWeek(shift(monday, 7)) }
}

export type EventGroup = 'today' | 'next' | 'thisWeek' | 'nextWeek' | 'earlier' | 'later'

/**
 * 一个交易日相对锚定日归哪组：今天（锚定日本身，锚定日是交易日时才有）、明天（锚定日之后的下一个交易日）、
 * 本周、下周（按锚定日所在的周一算，本周里已经过去的几天也算本周）、更早、更晚。今天、明天优先于本周、下周。
 */
export function eventGroup(tradeDate: string, anchor: string): EventGroup {
  if (tradeDate === anchor && isTradingDay(anchor, CALENDAR)) return 'today'
  if (tradeDate === nextTradingDay(anchor)) return 'next'
  const monday = weekStart(anchor)
  if (tradeDate < monday) return 'earlier'
  if (tradeDate < shift(monday, 7)) return 'thisWeek'
  if (tradeDate < shift(monday, 14)) return 'nextWeek'
  return 'later'
}

/** 看板一格看的那一天：today 是锚定日（不开市就是它之后的第一个交易日），next 是锚定日之后的下一个交易日。 */
export function focusDay(anchor: string, focus: 'today' | 'next'): string {
  if (focus === 'next') return nextTradingDay(anchor)
  return isTradingDay(anchor, CALENDAR) ? anchor : nextTradingDay(anchor)
}

/** [from, to] 里的上海交易日，从早到晚（给 data-engine 的事件归一当日历，含首尾）。 */
export function tradingDaysBetween(from: string, to: string): string[] {
  const out: string[] = []
  for (let at = from; at <= to; at = shift(at, 1)) if (isTradingDay(at, CALENDAR)) out.push(at)
  return out
}
