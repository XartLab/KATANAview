// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Account,
  Cashflow,
  Ledger,
  LedgerQuery,
  Order,
  Playbook,
  Tag,
  Trade,
  Trip,
  TripReview,
} from '@katanaview/ledger'

// 账户页把范围定在读台账时：单笔复盘、统计总数和净值会绕过列表过滤。独立日志仍可看全部账户。
// 空字符串在台账查询里代表全部，账户页未选中或已删除的账户要返回空集。
export function readJournalData(ledger: Ledger, fixedAccount?: string) {
  const all = ledger.queryAll({ kind: 'accounts' }) as Account[]
  const accounts = fixedAccount === undefined ? all : all.filter((a) => a.id === fixedAccount)
  const read = (kind: LedgerQuery['kind']) =>
    fixedAccount !== undefined && !accounts.length ? [] : ledger.queryAll({ kind, account: fixedAccount })
  const trades = read('trades') as Trade[]
  const orders = read('orders') as Order[]
  const rows = ledger.journalRows()
  return {
    accounts,
    rows: fixedAccount === undefined ? rows : rows.filter((row) => row.accountId === fixedAccount),
    trades,
    orders,
    trips: read('trips') as Trip[],
    cashflows: read('cashflows') as Cashflow[],
    reviews: read('tripReviews') as TripReview[],
    instruments:
      fixedAccount === undefined
        ? (ledger.queryAll({ kind: 'instruments' }) as { ref: string }[]).map((s) => s.ref)
        : [...new Set([...trades, ...orders].map((row) => row.instrument))].sort(),
    // 待确认弹窗按全库批次操作，只有独立日志提供入口。剧本和错误标签是全局字典。
    pending: fixedAccount === undefined ? (ledger.queryAll({ kind: 'trades', pending: true }) as Trade[]) : [],
    playbooks: ledger.queryAll({ kind: 'playbooks' }) as Playbook[],
    tags: ledger.queryAll({ kind: 'tags' }) as Tag[],
  }
}
