// SPDX-License-Identifier: AGPL-3.0-only
import { eventGroup, focusDay, nextTradingDay, windowWeeks, type EventGroup } from '@katanaview/market/cn-events'
import { CN_EVENT_CATEGORIES, type CnEventCategory, type CnEventKind } from '@katanaview/market/wire/cn/events'
import type { TableRow } from './table-rows'

// A 股事件日历件（CnEvents）的纯计算：表的行 → 事件、按药丸筛、三个读数、周视图的格、列表视图的按日分组（自选的票置顶）。
// 交易日、顺延、分组、分档的口径在市场包 cn-events.ts（金样例在那边），这里只做摆法。画法在 adapters/CnEventsView.tsx。

const TRADE_DATE = /^\d{4}-\d{2}-\d{2}$/
const BEIJING = 8 * 3_600_000

/**
 * 锚定日：联动组选了交易日就是它；没选时跟着表走：取到的表的 asOf 是服务定锚的那一刻（wire/cn/events.ts），按它的北京日期定，
 * 面板开着跨过零点、刷新回来的是新一天的两周，今天 / 明天与周窗口跟着换；表还没到（或取不到）才用 fallback（面板打开的时刻）。
 */
export function anchorOf(picked: string, table: unknown, fallback: number): string {
  if (TRADE_DATE.test(picked)) return picked
  const asOf = typeof table === 'object' && table !== null ? (table as { asOf?: unknown }).asOf : undefined
  const at = typeof asOf === 'number' && Number.isFinite(asOf) ? asOf : fallback
  return new Date(at + BEIJING).toISOString().slice(0, 10)
}

const DAY = 86_400_000

/**
 * 日子前面写的词，只对着真正的今天说：今天、日历上的明天、隔着周末或长假的下一个交易日。别的日子（往日、更后面的）是 null，只写日期。
 * 看往日时锚定日不是今天，所以不能按锚定日叫「今天」「明天」。
 */
export function dayWord(date: string, today: string): 'today' | 'tomorrow' | 'nextTrading' | null {
  if (date === today) return 'today'
  if (Date.parse(date) - Date.parse(today) === DAY) return 'tomorrow'
  return date === nextTradingDay(today) ? 'nextTrading' : null
}

export type CnEvent = {
  id: string
  symbol: string
  name: string
  category: CnEventCategory
  kind: CnEventKind
  date: string
  tradeDate: string
  shifted: boolean
  value: number | null
  shares: number | null
  ratio: number | null
  tier: 'small' | 'medium' | 'large' | null
  bonus: number | null
  period: string | null
  detail: string | null
}

const CATEGORIES: ReadonlySet<string> = new Set(CN_EVENT_CATEGORIES)
const TIERS: ReadonlySet<string> = new Set(['small', 'medium', 'large'])
const str = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)
const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null)

/** 表的行 → 事件；缺证券、类别、交易日的行不画（不是这个数据集的形状）。 */
export function eventsOf(rows: readonly TableRow[]): CnEvent[] {
  return rows.flatMap((row): CnEvent[] => {
    const symbol = str(row.symbol)
    const category = str(row.category)
    const tradeDate = str(row.tradeDate)
    if (!symbol || !category || !CATEGORIES.has(category) || !tradeDate) return []
    const tier = str(row.tier)
    return [
      {
        id: str(row.id) ?? `${symbol}:${tradeDate}:${String(row.kind)}`,
        symbol,
        name: str(row.name) ?? symbol,
        category: category as CnEventCategory,
        kind: (str(row.kind) ?? category) as CnEventKind,
        date: str(row.date) ?? tradeDate,
        tradeDate,
        shifted: row.shifted === true,
        value: num(row.value),
        shares: num(row.shares),
        ratio: num(row.ratio),
        tier: tier && TIERS.has(tier) ? (tier as CnEvent['tier']) : null,
        bonus: num(row.bonus),
        period: str(row.period),
        detail: str(row.detail),
      },
    ]
  })
}

/** 药丸：不选是全部。 */
export const pickKinds = (events: readonly CnEvent[], kinds: readonly string[]): CnEvent[] =>
  kinds.length === 0 ? [...events] : events.filter((event) => kinds.includes(event.category))

/** 每类几条（药丸上的数，不跟药丸筛）。 */
export function categoryCounts(events: readonly CnEvent[]): Record<CnEventCategory, number> {
  const counts = Object.fromEntries(CN_EVENT_CATEGORIES.map((category) => [category, 0])) as Record<
    CnEventCategory,
    number
  >
  for (const event of events) counts[event.category] += 1
  return counts
}

export type Readouts = {
  /** 锚定日之后下一个交易日的事件条数（全部类别）。 */
  next: number
  nextDay: string
  /** 本周各交易日解禁市值之和（元）；本周没有一条带市值的解禁是 null（写「—」，不写 0）。 */
  weekUnlock: number | null
  /** 本周有申购日的新股只数。 */
  weekIpo: number
}

/** 三个读数说的是日历本身，始终按全部类别算，不跟药丸筛（药丸只筛周历格与列表；筛成几类后「明日 0 件」会被读成明天没事）。 */
export function readoutsOf(events: readonly CnEvent[], anchor: string): Readouts {
  const nextDay = focusDay(anchor, 'next')
  // 本周 = 锚定日所在周一到周日的交易日（含已过的几天与「明天」落在本周的）。
  const week = new Set(windowWeeks(anchor).thisWeek)
  const thisWeek = (event: CnEvent) => week.has(event.tradeDate)
  const unlocks = events.filter((event) => event.category === 'unlock' && thisWeek(event) && event.value !== null)
  return {
    next: events.filter((event) => event.tradeDate === nextDay).length,
    nextDay,
    weekUnlock: unlocks.length === 0 ? null : unlocks.reduce((sum, event) => sum + event.value!, 0),
    weekIpo: new Set(
      events.filter((event) => event.kind === 'ipoApply' && thisWeek(event)).map((event) => event.symbol),
    ).size,
  }
}

export type DayCell = {
  date: string
  group: EventGroup
  counts: Record<CnEventCategory, number>
  total: number
  /** 当天的解禁市值之和（元），没有是 null：格里写一行，看一眼就知道哪天的解禁重。 */
  unlockValue: number | null
}

/** 周视图：两周，每周一列一个交易日，每格按类别计数（已按药丸筛过的事件）。 */
export function weekGrid(picked: readonly CnEvent[], anchor: string): { thisWeek: DayCell[]; nextWeek: DayCell[] } {
  const { thisWeek, nextWeek } = windowWeeks(anchor)
  const cell = (date: string): DayCell => {
    const own = picked.filter((event) => event.tradeDate === date)
    const unlocks = own.filter((event) => event.category === 'unlock' && event.value !== null)
    return {
      date,
      group: eventGroup(date, anchor),
      counts: categoryCounts(own),
      total: own.length,
      unlockValue: unlocks.length === 0 ? null : unlocks.reduce((sum, event) => sum + event.value!, 0),
    }
  }
  return { thisWeek: thisWeek.map(cell), nextWeek: nextWeek.map(cell) }
}

export type DayGroup = { date: string; group: EventGroup; events: (CnEvent & { watched: boolean })[] }

/**
 * 列表视图：按交易日分组，日子从早到晚；组内自选的票在前（标出），其余照数据集的次序（类别、细分、数值大的在前）。
 * day 给了只留那一天（看板一格只看今天或明天）。
 */
export function dayGroups(
  picked: readonly CnEvent[],
  anchor: string,
  watchlist: readonly string[],
  day?: string,
): DayGroup[] {
  const watch = new Set(watchlist)
  const byDay = new Map<string, (CnEvent & { watched: boolean })[]>()
  for (const event of picked) {
    if (day !== undefined && event.tradeDate !== day) continue
    const list = byDay.get(event.tradeDate) ?? []
    list.push({ ...event, watched: watch.has(event.symbol) })
    byDay.set(event.tradeDate, list)
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, events]) => ({
      date,
      group: eventGroup(date, anchor),
      // 稳定排序：自选的在前，其余次序不动。
      events: events
        .map((event, index) => ({ event, index }))
        .sort((a, b) => Number(b.event.watched) - Number(a.event.watched) || a.index - b.index)
        .map(({ event }) => event),
    }))
}
