// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import {
  filterBy,
  type Account,
  type AccountSource,
  type Clock,
  type JournalFilter,
  type Money,
  type Tag,
  type Trip,
  type TripReview,
} from '@katanaview/ledger'

// 「交易」页的 view 模型：台账派生出来的一笔笔交易（trips.ts，空仓到空仓，决策记录 0027）→ 表里的一行。
// 过滤照顶上那一行：时段、来源、成交精度按开仓时间算（进行中的还没有平仓时间；台账的 trips 查询也按开仓时间截时段），
// 账户、品种照常，剧本看这一笔复盘里挂的剧本（没写复盘就是没有剧本）。归档账户的不列（同日志页）。

export type TripRow = {
  id: string
  accountId: string
  accountSource: AccountSource
  /** 按 K 线估算的回放账户（默认被「成交精度」筛掉）。 */
  estimated: boolean
  instrument: string
  direction: 'long' | 'short'
  status: 'open' | 'closed'
  openTime: number
  closeTime: number | null
  holdMs: number | null
  avgEntry: string
  avgExit: string | null
  /** 净盈亏；进行中的只含已平掉的部分。 */
  net: string
  pnlCurrency: string
  fees: Money[]
  reviewed: boolean
  playbookId: string | null
  tagIds: string[]
  /** 平的比持仓多，多出的部分没有开仓数据（同日志页的「缺开仓」）。 */
  missingOpen: boolean
  /** 从期初持仓开始：开仓价是对账单给的，不是真实成交。 */
  fromOpening: boolean
}

/** 什么都不筛：算过滤之前一共有几笔（空态里说清是没有交易，还是被过滤筛掉了）。 */
export const NO_FILTER: JournalFilter = {
  period: 'all',
  from: '',
  to: '',
  account: '',
  source: '',
  instrument: '',
  playbook: '',
  fills: '',
}

export function tripRows(input: {
  trips: readonly Trip[]
  reviews: readonly TripReview[]
  accounts: readonly Account[]
  filter: JournalFilter
  now: number
  clock: Clock
}): TripRow[] {
  const { trips, reviews, accounts, filter, now, clock } = input
  const review = new Map(reviews.map((r) => [r.id, r]))
  const account = new Map(accounts.map((a) => [a.id, a]))
  const rows: TripRow[] = []
  for (const trip of trips) {
    const owner = account.get(trip.accountId)
    if (!owner || owner.archivedAt !== null) continue
    const note = review.get(trip.id)
    rows.push({
      id: trip.id,
      accountId: trip.accountId,
      accountSource: owner.source,
      estimated: owner.replay?.fidelity === 'bar',
      instrument: trip.instrument,
      direction: trip.direction,
      status: trip.status,
      openTime: trip.openTime,
      closeTime: trip.closeTime,
      holdMs: trip.holdMs,
      avgEntry: trip.avgEntry,
      avgExit: trip.avgExit,
      net: trip.net,
      pnlCurrency: trip.pnlCurrency,
      fees: trip.fees,
      reviewed: note !== undefined,
      playbookId: note?.playbookId ?? null,
      tagIds: note?.tagIds ?? [],
      missingOpen: trip.flags.includes('missingOpen'),
      fromOpening: trip.flags.includes('fromOpening'),
    })
  }
  return filterBy(
    rows,
    (row) => ({
      time: row.openTime,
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
}

/** 状态列的字：进行中 / 已平；缺开仓的在后面标出来。 */
export function tripStatusText(row: Pick<TripRow, 'status' | 'missingOpen'>): string {
  if (row.status === 'open') return t`进行中`
  return row.missingOpen ? t`已平（缺开仓）` : t`已平`
}

/** 错误类型列的字：这一笔复盘里挂的错误类型名（标签已删的跳过），逗号隔开。 */
export const tripMistakeNames = (row: Pick<TripRow, 'tagIds'>, tags: readonly Tag[]): string =>
  row.tagIds
    .map((id) => tags.find((tag) => tag.id === id)?.name)
    .filter((name) => name !== undefined)
    .join(', ')
