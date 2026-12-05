// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay } from './rules.ts'
import { CN_CALENDAR, CN_CALENDAR_KINDS, type CnCalendarKind } from './wire/cn/calendar.ts'
import type { DatasetRow } from './wire/dataset.ts'

// A 股事件日历的纯计算（#2711）：事件归一、PIT（按公告日）、按交易日分组、次日、和自选求交集、解禁占流通比。
// 服务端（真实源与模拟源）用 calendarEvent 归一后出表、用 visibleAt 做往日回放的过滤；界面用 parseCalendarRows 读回，再分组、置顶。
// 参照：tick-stock-panel 与 QuantDinger 都没有 A 股事件日历（2026-12-06 读：TSP backend/app/api/ext_data.py、data_providers/ 里没有解禁、申购、
// 预约披露；QuantDinger backend_api_python/app/data_providers/economic_calendar.py 只有宏观，借了它「往后看 14 天、事件按重要性排」的思路），
// 这里按我们的数据集契约自己写。

/** 界面的类别（药丸）：登记日与除权日合成分红送转、停牌与复牌合成停复牌。次序就是药丸与同一天里的排序。 */
export const CALENDAR_CATEGORIES = [
  'unlock',
  'ipoSubscribe',
  'ipoListing',
  'earnings',
  'dividend',
  'meeting',
  'suspension',
] as const
export type CalendarCategory = (typeof CALENDAR_CATEGORIES)[number]

export const CALENDAR_CATEGORY: Readonly<Record<CnCalendarKind, CalendarCategory>> = {
  ipoSubscribe: 'ipoSubscribe',
  ipoListing: 'ipoListing',
  unlock: 'unlock',
  earnings: 'earnings',
  dividendRecord: 'dividend',
  exDividend: 'dividend',
  meeting: 'meeting',
  suspend: 'suspension',
  resume: 'suspension',
}

/**
 * 解禁占流通比到多少算「大比例解禁」，在同一天里排到自选之后、别的事件之前，并标出来（%）。
 * 依据：待定——起始值 10；2026-12-06 实测东方财富 RPT_LIFT_STAGE 2026-11-01 至 12-20 的 215 条解禁，占比中位数 2.8%、四分之三分位 28.1%，
 * ≥10% 的 79 条（约 37%），一天几十条时还嫌多；该取多少要看解禁后的走势，测量票 #2714。
 */
export const LARGE_UNLOCK_PERCENT = 10

const DATE = /^\d{4}-\d{2}-\d{2}$/
const DAY = 86_400_000

export type CalendarEvent = {
  id: string
  kind: CnCalendarKind
  category: CalendarCategory
  eventDate: string
  noticeDate: string | null
  symbol: string
  name: string
  detail: string | null
  shares: number | null
  amount: number | null
  floatShares: number | null
  /** 解禁股数占解禁前流通股本（%），只有解禁有。 */
  floatRatio: number | null
  price: number | null
}

/**
 * 一类取不到时写进表来源 incomplete 的一句（#2718 Codex P2）：开头是认得出的「missing categories [unlock,earnings]」，界面据此在药丸上标取数失败、
 * 空态写哪几类没取到，不把「取不到」画成「没有事件」。后面接给人看的原因。incomplete 是自由文字，几句之间用「; 」连，所以这里不用分号。
 */
export function calendarMissingNote(categories: readonly CalendarCategory[], detail: string): string {
  return `missing categories [${categories.join(',')}]: ${detail.replaceAll(';', ',')}`
}

/** 从表来源的 incomplete 里读出没取到的类别（calendarMissingNote 写的那几句）；没有、认不出的是空数组。 */
export function calendarMissing(incomplete: unknown): CalendarCategory[] {
  if (typeof incomplete !== 'string') return []
  const found = new Set<CalendarCategory>()
  for (const match of incomplete.matchAll(/missing categories \[([A-Za-z,]+)\]/g))
    for (const id of match[1]!.split(','))
      if ((CALENDAR_CATEGORIES as readonly string[]).includes(id)) found.add(id as CalendarCategory)
  return CALENDAR_CATEGORIES.filter((category) => found.has(category))
}

/** 连接器交给 calendarEvent 的一件事：id、类别、占比由它算。 */
export type CalendarInput = Omit<CalendarEvent, 'id' | 'category' | 'floatRatio'>

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const textOrNull = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** 解禁股数占解禁前流通股本的比例（%，3.66 表示 3.66%）；缺数、流通股本不是正数是 null，不写 0。 */
export function unlockFloatRatio(shares: number | null, floatShares: number | null): number | null {
  if (shares === null || floatShares === null || !(shares >= 0) || !(floatShares > 0)) return null
  return (shares / floatShares) * 100
}

/**
 * 归一一件事：日期必须是 YYYY-MM-DD、公告日不晚于事件日（晚于的是上游把别的日子填进来了，公告日当作没有）、种类认得、有品种；
 * 对不上的回 null（调用方跳过并写进来源的 incomplete，不让一行坏数据把整张表判成格式不对）。id 是「种类:品种:事件日」，同一件事两家上游给两遍也只留一行。
 */
export function calendarEvent(input: CalendarInput): CalendarEvent | null {
  if (!(CN_CALENDAR_KINDS as readonly string[]).includes(input.kind)) return null
  if (!DATE.test(input.eventDate) || !input.symbol) return null
  const notice =
    input.noticeDate && DATE.test(input.noticeDate) && input.noticeDate <= input.eventDate ? input.noticeDate : null
  const floatShares = finite(input.floatShares)
  const shares = finite(input.shares)
  return {
    id: `${input.kind}:${input.symbol}:${input.eventDate}`,
    kind: input.kind,
    category: CALENDAR_CATEGORY[input.kind],
    eventDate: input.eventDate,
    noticeDate: notice,
    symbol: input.symbol,
    name: input.name,
    detail: textOrNull(input.detail),
    shares,
    amount: finite(input.amount),
    floatShares,
    floatRatio: input.kind === 'unlock' ? unlockFloatRatio(shares, floatShares) : null,
    price: finite(input.price),
  }
}

/** 事件 → 数据集的行（字段次序照 CN_CALENDAR）。 */
export function calendarRow(event: CalendarEvent): DatasetRow {
  const row: DatasetRow = {}
  for (const { name } of CN_CALENDAR.fields) row[name] = (event as Record<string, unknown>)[name] as DatasetRow[string]
  return row
}

/** 读回表里的行（前端）：逐行重新归一，坏行跳过；同一 id 只留第一行。 */
export function parseCalendarRows(rows: readonly Record<string, unknown>[]): CalendarEvent[] {
  const seen = new Set<string>()
  const events: CalendarEvent[] = []
  for (const row of rows) {
    const event = calendarEvent({
      kind: row.kind as CnCalendarKind,
      eventDate: typeof row.eventDate === 'string' ? row.eventDate : '',
      noticeDate: textOrNull(row.noticeDate),
      symbol: typeof row.symbol === 'string' ? row.symbol : '',
      name: typeof row.name === 'string' ? row.name : '',
      detail: textOrNull(row.detail),
      shares: finite(row.shares),
      amount: finite(row.amount),
      floatShares: finite(row.floatShares),
      price: finite(row.price),
    })
    if (!event || seen.has(event.id)) continue
    seen.add(event.id)
    events.push(event)
  }
  return events
}

/**
 * 往日回放的 PIT：站在 asOf 那天，只留那天已经能知道的事件。能知道的日子是公告日；没有公告日的（上游不给）退到事件日本身：
 * 宁可回放时少看到几件（新股、解禁、停复牌要到当天才出现），也不拿后来才知道的事冒充当时知道。实时（不回放）不调它：取数那一刻上游给的都已公告。
 */
export function visibleAt(events: readonly CalendarEvent[], asOf: string): CalendarEvent[] {
  return events.filter((event) => (event.noticeDate ?? event.eventDate) <= asOf)
}

const shift = (date: string, days: number) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10)

/** [from, from + days] 两头都含的自然日窗口。 */
export const calendarWindow = (from: string, days: number): { from: string; to: string } => ({
  from,
  to: shift(from, days),
})

/** A 股交易日历上 date 之后的下一个交易日（不含 date）。 */
export function nextTradingDay(date: string): string {
  let at = date
  do at = shift(at, 1)
  while (!isTradingDay(at, 'cn'))
  return at
}

/** 事件落在哪个交易日：当天开市就是当天，休市（周末、节假日开的股东大会）归到之后第一个交易日。 */
export const tradingDayOf = (date: string): string => (isTradingDay(date, 'cn') ? date : nextTradingDay(date))

/** 「次日」：站在 asOf 看的下一个交易日（盘后看的是明天开盘那天）。 */
export const nextDayOf = (asOf: string): string => nextTradingDay(asOf)

/** 一件事为什么置顶：在自选里、大比例解禁，或都不是。 */
export type CalendarPriority = 'watched' | 'large' | null

export function priorityOf(event: CalendarEvent, watched: ReadonlySet<string>): CalendarPriority {
  if (watched.has(event.symbol)) return 'watched'
  if (event.floatRatio !== null && event.floatRatio >= LARGE_UNLOCK_PERCENT) return 'large'
  return null
}

const RANK: Readonly<Record<string, number>> = { watched: 0, large: 1 }
const categoryRank = (category: CalendarCategory) => CALENDAR_CATEGORIES.indexOf(category)

/** 同一天里的次序：自选在前，大比例解禁其次，再按类别次序，同类里解禁按占比、别的按金额从大到小，最后按代码。 */
export function compareEvents(watched: ReadonlySet<string>) {
  return (a: CalendarEvent, b: CalendarEvent): number => {
    const pa = RANK[priorityOf(a, watched) ?? ''] ?? 2
    const pb = RANK[priorityOf(b, watched) ?? ''] ?? 2
    if (pa !== pb) return pa - pb
    if (a.category !== b.category) return categoryRank(a.category) - categoryRank(b.category)
    const size = (event: CalendarEvent) => event.floatRatio ?? event.amount ?? -1
    if (size(a) !== size(b)) return size(b) - size(a)
    return a.symbol < b.symbol ? -1 : a.symbol > b.symbol ? 1 : a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0
  }
}

export type CalendarDay = { day: string; events: CalendarEvent[] }

/** 按交易日分组，日子从早到晚；组内照 compareEvents 排。休市日的事件归到下一个交易日那一组。 */
export function groupByTradingDay(events: readonly CalendarEvent[], watched: ReadonlySet<string>): CalendarDay[] {
  const groups = new Map<string, CalendarEvent[]>()
  for (const event of events) {
    const day = tradingDayOf(event.eventDate)
    const list = groups.get(day)
    if (list) list.push(event)
    else groups.set(day, [event])
  }
  const order = compareEvents(watched)
  return [...groups.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, list]) => ({ day, events: list.sort(order) }))
}

/** 和自选的交集：品种在自选里的事件，按交易日、再照 compareEvents 排。 */
export function watchedEvents(events: readonly CalendarEvent[], watched: ReadonlySet<string>): CalendarEvent[] {
  const order = compareEvents(watched)
  return events
    .filter((event) => watched.has(event.symbol))
    .sort((a, b) => {
      const da = tradingDayOf(a.eventDate)
      const db = tradingDayOf(b.eventDate)
      return da !== db ? (da < db ? -1 : 1) : order(a, b)
    })
}

/** 各类别的条数（药丸上写的）：每类都有一项，没有的是 0。 */
export function categoryCounts(events: readonly CalendarEvent[]): Record<CalendarCategory, number> {
  const counts = Object.fromEntries(CALENDAR_CATEGORIES.map((category) => [category, 0])) as Record<
    CalendarCategory,
    number
  >
  for (const event of events) counts[event.category] += 1
  return counts
}

/** 只留选中的类别；一个都没选是全部。 */
export const pickCategories = (events: readonly CalendarEvent[], picked: readonly string[]): CalendarEvent[] =>
  picked.length === 0 ? [...events] : events.filter((event) => picked.includes(event.category))

/** date 所在那一周的周一到周五（自然日，含休市日：周视图把休市的那天也画出来、写休市）。 */
export function weekOf(date: string): string[] {
  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const monday = shift(date, weekday === 0 ? -6 : 1 - weekday)
  return [0, 1, 2, 3, 4].map((offset) => shift(monday, offset))
}

/** 窗口 [from, to] 涉及的各周的周一（周视图翻页用），从早到晚。 */
export function weeksIn(from: string, to: string): string[] {
  const mondays: string[] = []
  for (let monday = weekOf(from)[0]!; monday <= to; monday = shift(monday, 7)) mondays.push(monday)
  return mondays
}
