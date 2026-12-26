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
// 统计页、剧本页也用这些行，按「一笔」算（#579）：那时 forStats 打开，换两处口径——时段按平仓（回到空仓）的时间算
// （盈亏是平仓时才落袋的，同以往的统计），剧本复盘里没挂时用这一笔最后一次平仓成交上挂的（日志页逐行选的剧本，决策记录 0027 留给统计定）。
// 行本身满足 journal-stats 的 StatTrip，直接喂给统计。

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
  /** 这一笔里持仓量（绝对值）最大到多少：分批开的看总量，不是第一张单的量。 */
  qty: string
  holdMs: number | null
  avgEntry: string
  avgExit: string | null
  /** 净盈亏；进行中的只含已平掉的部分。 */
  net: string
  /** 毛盈亏（统计要用）。 */
  pnl: string
  pnlCurrency: string
  fees: Money[]
  /** 成交额与币种（统计按品种看资金分布要用）。 */
  notional: string
  notionalCurrency: string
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
  /** 给统计用（见文件头）：时段按平仓时间，剧本复盘没挂时用 closePlaybook。默认关，「交易」页不开。 */
  forStats?: boolean
  /** 成交 id → 这笔成交上挂的剧本（Trade.playbookId）；forStats 时才用。 */
  closePlaybook?: (fillId: string) => string | null
}): TripRow[] {
  const { trips, reviews, accounts, filter, now, clock, forStats = false, closePlaybook } = input
  const review = new Map(reviews.map((r) => [r.id, r]))
  const account = new Map(accounts.map((a) => [a.id, a]))
  const rows: TripRow[] = []
  for (const trip of trips) {
    const owner = account.get(trip.accountId)
    if (!owner || owner.archivedAt !== null) continue
    const note = review.get(trip.id)
    const lastClose = [...trip.steps].reverse().find((step) => step.effect === 'close')
    const fallback = forStats && lastClose && closePlaybook ? closePlaybook(lastClose.fillId) : null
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
      qty: trip.maxQty,
      holdMs: trip.holdMs,
      avgEntry: trip.avgEntry,
      avgExit: trip.avgExit,
      net: trip.net,
      pnl: trip.pnl,
      pnlCurrency: trip.pnlCurrency,
      fees: trip.fees,
      notional: trip.notional,
      notionalCurrency: trip.notionalCurrency,
      reviewed: note !== undefined,
      playbookId: note?.playbookId ?? fallback,
      tagIds: note?.tagIds ?? [],
      missingOpen: trip.flags.includes('missingOpen'),
      fromOpening: trip.flags.includes('fromOpening'),
    })
  }
  return filterBy(
    rows,
    (row) => ({
      time: forStats ? (row.closeTime ?? row.openTime) : row.openTime,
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
