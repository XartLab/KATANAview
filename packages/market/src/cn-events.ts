// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay, previousTradingDay } from './rules'
import { CN_EVENT_CATEGORIES, CN_EVENT_KINDS, type CnEventCategory, type CnEventKind } from './wire/cn/events'
import type { DatasetRow } from './wire/dataset'

// A 股事件日历的口径（#2699）：事件日归到上海交易日、按「今天 / 明天 / 本周 / 下周」分组、解禁按占流通比例分档。
// 连接器（service exchanges/ashare/events.ts）、模拟源（sim/cn-events.ts）与界面（analysis/cn-events-model.ts）共用这一份，金样例在 cn-events.vectors.json。
// 窗口与分组的思路参照 QuantDinger 的经济日历（brokermr810/QuantDinger@08da2f4，backend_api_python/app/data_providers/economic_calendar.py：
// 以今天为锚取前后几天、按重要度分级），只借思路，按交易日重写：窗口是锚定日所在的周一到下周日，日子一律按交易日算，不按自然日。
// 顺延的口径同 TSP（shy3130/tick-stock-panel@51f0929，MIT，backend/app/services/trading_day.py）：非交易日往后找第一个交易日。

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const CALENDAR = 'cn'

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** 这一天之后（不含）的第一个交易日。日历里没有的年份按周一至周五算（rules.ts 的 isTradingDay）。 */
export function nextTradingDay(date: string): string {
  let at = shift(date, 1)
  while (!isTradingDay(at, CALENDAR)) at = shift(at, 1)
  return at
}

/** 事件日归到哪个交易日：是交易日就是它自己；周末、休市日顺延到下一个交易日，shifted 为 true。 */
export function toTradeDate(date: string): { tradeDate: string; shifted: boolean } {
  return isTradingDay(date, CALENDAR)
    ? { tradeDate: date, shifted: false }
    : { tradeDate: nextTradingDay(date), shifted: true }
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

/**
 * 解禁按「解禁股数 ÷ 解禁前流通股」分档，档的下界（含）。
 * 依据：实测 2026-12-06 东方财富 RPT_LIFT_STAGE，FREE_DATE 2025-12-01..2026-11-30 共 1598 条，FREE_RATIO P50 2.9%、P75 23.0%；
 * 5% 约在 P55、25% 约在 P76，三档约「一半多 / 两成 / 四分之一」。档位能不能区分解禁后走势待定，测量票 #2700。
 */
export const UNLOCK_TIERS = { medium: 0.05, large: 0.25 } as const
export type UnlockTier = 'small' | 'medium' | 'large'

/** 解禁的档；比例缺值（上游没给、不是有限数）是 null，不当成 0 归进小档。 */
export function unlockTier(ratio: number | null | undefined): UnlockTier | null {
  if (typeof ratio !== 'number' || !Number.isFinite(ratio) || ratio < 0) return null
  return ratio >= UNLOCK_TIERS.large ? 'large' : ratio >= UNLOCK_TIERS.medium ? 'medium' : 'small'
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

/** 上游的一个事件，归一之前：日子是上游写的（YYYY-MM-DD），数是上游的值换成我们的单位之后。 */
export type RawCnEvent = {
  kind: CnEventKind
  symbol: string
  name: string
  date: string
  value?: number | null
  unit?: string | null
  shares?: number | null
  ratio?: number | null
  bonus?: number | null
  period?: string | null
  detail?: string | null
  source: string
}

const ORDER = new Map<string, number>(CN_EVENT_CATEGORIES.map((category, index) => [category, index]))
const KIND_ORDER = new Map<string, number>(Object.keys(CN_EVENT_KINDS).map((kind, index) => [kind, index]))
const num = (value: number | null | undefined) => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/**
 * 归一：每条补上 tradeDate、shifted、time（tradeDate 北京时间 0 点）、类别、解禁的档；只留 tradeDate 落在窗口 [from, to] 里的；
 * 同一只票同一种事件同一天只留一条（上游分页重叠、两次查询都命中时），同一只票同一天不同的事件各自一条。
 * 次序：交易日、类别（CN_EVENT_CATEGORIES 的次序）、细分、数值大的在前、代码。
 */
export function normalizeEvents(raw: readonly RawCnEvent[], window: { from: string; to: string }): DatasetRow[] {
  const seen = new Set<string>()
  const rows: DatasetRow[] = []
  for (const event of raw) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(event.date)) continue
    const { tradeDate, shifted } = toTradeDate(event.date)
    if (tradeDate < window.from || tradeDate > window.to) continue
    const id = `${event.kind}:${event.symbol}:${event.date}`
    if (seen.has(id)) continue
    seen.add(id)
    const category = CN_EVENT_KINDS[event.kind]
    const ratio = num(event.ratio)
    rows.push({
      id,
      time: Date.parse(`${tradeDate}T00:00:00Z`) - BEIJING,
      symbol: event.symbol,
      name: event.name,
      category,
      kind: event.kind,
      date: event.date,
      tradeDate,
      shifted,
      value: num(event.value),
      unit: event.unit ?? null,
      shares: num(event.shares),
      ratio,
      tier: category === 'unlock' ? unlockTier(ratio) : null,
      bonus: num(event.bonus),
      period: event.period ?? null,
      detail: event.detail ?? null,
      source: event.source,
    })
  }
  return rows.sort(
    (a, b) =>
      String(a.tradeDate).localeCompare(String(b.tradeDate)) ||
      ORDER.get(String(a.category))! - ORDER.get(String(b.category))! ||
      KIND_ORDER.get(String(a.kind))! - KIND_ORDER.get(String(b.kind))! ||
      (num(b.value as number) ?? -Infinity) - (num(a.value as number) ?? -Infinity) ||
      String(a.symbol).localeCompare(String(b.symbol)),
  )
}

export type { CnEventCategory, CnEventKind }
