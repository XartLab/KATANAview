// SPDX-License-Identifier: AGPL-3.0-only
import type { Account, AccountSummary, Valuation, ValuationOf } from '@katanaview/ledger'
import { marginAccountId } from './position-risk'
import type { MarginViews } from './use-margin-account'

const UNKNOWN: Valuation = { qty: null, avgPrice: null, mark: null, unrealized: null, priceStoppedAt: null }

/**
 * 有保证金快照的账户，每份持仓的价与浮动盈亏照服务那份写（标记价优先），界面不按最新价另算一个数。
 * 断线时是留着的最后一份，带停在哪一刻；从来没收到过、快照里还没有这份持仓：写不出。没有快照的账户（手工、导入、交易所、引擎）返回 undefined，按最新价算。
 */
export function snapshotValuation(
  accounts: readonly Account[],
  summaries: ReadonlyMap<string, AccountSummary>,
  views: MarginViews,
): ValuationOf {
  const own = new Set(
    accounts.filter((row) => marginAccountId(row, summaries.get(row.id)) !== null).map((row) => row.id),
  )
  return (accountId, instrument) => {
    const view = views.get(accountId)
    // null：服务说这个账户没有场所（本机记的模拟账户）
    if (!own.has(accountId) || view === null) return undefined
    return view?.holdings.find((row) => row.ref === instrument) ?? UNKNOWN
  }
}
