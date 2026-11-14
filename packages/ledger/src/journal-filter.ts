// SPDX-License-Identifier: AGPL-3.0-only
import { dayKey, daysInMonth, parseDayKey, type Clock } from './journal-clock.ts'
import type { JournalRow } from './journal.ts'
import { ACCOUNT_SOURCES, type AccountSource, type Message } from './types.ts'

// 交易日志顶上那一行过滤（#232 实测 ATAS X）：时段（全部 / 今天 / 近 7 天 / 近 30 天 / 近 3 月 / 近一年 / 自定义）、起止日期、
// 账户、品种、剧本。时段按平仓时间算（盈亏是平仓时才落袋的），按本地日历的天切。
// 另有成交精度（#394、决策记录 0032）：按 K 线估算的回放交易和真实成交分开统计，面板默认只看真实成交，不混算。

export type Period = 'all' | 'today' | '7d' | '30d' | '3m' | '1y' | 'custom'
export const PERIODS: readonly (readonly [Period, Message])[] = [
  ['all', /*i18n*/ { id: 'ledger.filter.all', message: '全部' }],
  ['today', /*i18n*/ { id: 'ledger.filter.today', message: '今天' }],
  ['7d', /*i18n*/ { id: 'ledger.filter.7d', message: '近 7 天' }],
  ['30d', /*i18n*/ { id: 'ledger.filter.30d', message: '近 30 天' }],
  ['3m', /*i18n*/ { id: 'ledger.filter.3m', message: '近 3 月' }],
  ['1y', /*i18n*/ { id: 'ledger.filter.1y', message: '近一年' }],
  ['custom', /*i18n*/ { id: 'ledger.filter.custom', message: '自定义' }],
]

/** 剧本过滤的两个特殊值：'' 是全部剧本，NO_PLAYBOOK 是没挂剧本的。 */
export const NO_PLAYBOOK = '__none'

export type JournalFilter = {
  period: Period
  /** 自定义时段的起止日（含两端），'YYYY-MM-DD'；空表示不限那一头。 */
  from: string
  to: string
  /** 账户 id、品种 ref，空表示全部。 */
  account: string
  /** 账户的来源，空表示全部：只看回放、只看实盘……（#253：历次回放交易要能筛出来复盘）。 */
  source: '' | AccountSource
  instrument: string
  playbook: string
  /** 成交精度：real 只看交易所的真实成交（含按逐笔撮合的回放），estimated 只看按 K 线估算的回放，空是两种都算。 */
  fills: '' | Fills
}

export type Fills = 'real' | 'estimated'
export const FILLS: readonly (readonly [Fills, Message])[] = [
  ['real', /*i18n*/ { id: 'ledger.filter.realFills', message: '真实成交' }],
  ['estimated', /*i18n*/ { id: 'ledger.filter.estimatedFills', message: '按 K 线估算' }],
]
export const isFills = (value: unknown): value is Fills => FILLS.some(([id]) => id === value)

export const SOURCE_NAMES: Readonly<Record<AccountSource, Message>> = {
  manual: /*i18n*/ { id: 'ledger.source.manual', message: '手工' },
  import: /*i18n*/ { id: 'ledger.source.import', message: '导入' },
  sim: /*i18n*/ { id: 'ledger.source.sim', message: '模拟' },
  replay: /*i18n*/ { id: 'ledger.source.replay', message: '回放' },
  paper: /*i18n*/ { id: 'ledger.source.paper', message: '模拟盘' },
  live: /*i18n*/ { id: 'ledger.source.live', message: '实盘' },
}
export const isSource = (value: unknown): value is AccountSource => ACCOUNT_SOURCES.includes(value as AccountSource)

export const isPeriod = (value: unknown): value is Period => PERIODS.some(([id]) => id === value)

/** 时段对应的 [from, to) 毫秒；null 是不限。 */
export function periodRange(
  filter: Pick<JournalFilter, 'period' | 'from' | 'to'>,
  now: number,
  clock: Clock,
): { from: number | null; to: number | null } {
  const today = clock.parts(now)
  const startOf = (offsetDays: number) => clock.midnight(today.year, today.month, today.day + offsetDays)
  switch (filter.period) {
    case 'all':
      return { from: null, to: null }
    case 'today':
      return { from: startOf(0), to: startOf(1) }
    case '7d':
      return { from: startOf(-6), to: startOf(1) }
    case '30d':
      return { from: startOf(-29), to: startOf(1) }
    case '3m':
    case '1y': {
      const months = filter.period === '3m' ? 3 : 12
      // 往前数 N 个月的同一天；那个月没有这一天（3 月 31 日往前 1 个月）落到那个月的最后一天
      const total = today.year * 12 + (today.month - 1) - months
      const year = Math.floor(total / 12)
      const month = (total % 12) + 1
      return { from: clock.midnight(year, month, Math.min(today.day, daysInMonth(year, month))), to: startOf(1) }
    }
    case 'custom': {
      const from = parseDayKey(filter.from)
      const to = parseDayKey(filter.to)
      return {
        from: from ? clock.midnight(from.year, from.month, from.day) : null,
        to: to ? clock.midnight(to.year, to.month, to.day + 1) : null,
      }
    }
  }
}

export type FilterKey = {
  time: number
  accountId: string
  accountSource?: AccountSource
  instrument: string
  playbookId?: string | null
  /** 是不是按 K 线估算的回放交易；不给当真实成交。 */
  estimated?: boolean
}

/** 通用的过滤：日志行、成交、委托都用它。委托没有剧本（playbookId 不给），剧本过滤对它不起作用。 */
export function filterBy<T>(
  items: readonly T[],
  keyOf: (item: T) => FilterKey,
  filter: JournalFilter,
  now: number,
  clock: Clock,
): T[] {
  const { from, to } = periodRange(filter, now, clock)
  return items.filter((item) => {
    const key = keyOf(item)
    return (
      (from === null || key.time >= from) &&
      (to === null || key.time < to) &&
      (!filter.account || key.accountId === filter.account) &&
      (!filter.source || key.accountSource === filter.source) &&
      (!filter.instrument || key.instrument === filter.instrument) &&
      (!filter.fills || (key.estimated ?? false) === (filter.fills === 'estimated')) &&
      (!filter.playbook ||
        key.playbookId === undefined ||
        (filter.playbook === NO_PLAYBOOK ? key.playbookId === null : key.playbookId === filter.playbook))
    )
  })
}

/** 日志行按平仓时间过滤。 */
export const filterRows = (
  rows: readonly JournalRow[],
  filter: JournalFilter,
  now: number,
  clock: Clock,
): JournalRow[] =>
  filterBy(
    rows,
    (row) => ({
      time: row.closeTime,
      accountId: row.accountId,
      accountSource: row.accountSource,
      instrument: row.instrument,
      playbookId: row.playbookId,
      estimated: row.estimated,
    }),
    filter,
    now,
    clock,
  )

/** 过滤行上显示的时段范围（本地日期）；不限的那头是 null。 */
export function rangeLabel(
  filter: Pick<JournalFilter, 'period' | 'from' | 'to'>,
  now: number,
  clock: Clock,
): { from: string | null; to: string | null } {
  const { from, to } = periodRange(filter, now, clock)
  return {
    from: from === null ? null : dayKey(clock.parts(from)),
    to: to === null ? null : dayKey(clock.parts(to - 1)),
  }
}
