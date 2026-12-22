// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { usePanelHost } from '../kit/host'
import { readFills } from '../ledger-tables/book-sellable'
import { accountRows, readSummaries } from '../ledger-tables/ledger-view'
import { usePositionBookInput } from '../ledger-tables/use-book-input'
import { useLedgerRead, useLedgerState } from '../ledger-tables/use-ledger'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { accountDetails, accountFills, marginAccountId, selectedAccount } from './account-data'

// 账户名会随连接重命名。切换与筛选始终按 ID，列表另保留已归档账户。
// 行情逐笔刷新时，成交不用跟着重排。
export function useAccountData(selectedId: unknown, list: boolean, privacy: boolean) {
  const input = usePositionBookInput()
  const state = useLedgerState()
  const summaries = useLedgerRead(readSummaries)
  const trades = useLedgerRead(readFills)
  const accounts = useMemo(() => input.accounts.filter((a) => a.archivedAt === null), [input.accounts])
  const account = selectedAccount(accounts, selectedId)
  const showList = list || !account
  const rows = useMemo(
    () => (showList ? accountRows({ ...input, summaries, state, privacy }) : []),
    [showList, input, summaries, state, privacy],
  )
  const current = showList || privacy ? undefined : account
  const summary = current && summaries.get(current.id)
  const { execution } = usePanelHost()
  const trigger = useMemo(
    () => ({ summary, prices: input.prices, ownQuote: input.ownQuote }),
    [summary, input.prices, input.ownQuote],
  )
  const snapshot = useMarginAccount(execution, marginAccountId(current, summary), trigger)
  const details = useMemo(
    () => current && accountDetails(input, current, summary, snapshot),
    [input, current, summary, snapshot],
  )
  const fills = useMemo(() => (current ? accountFills(trades, current.id) : []), [trades, current])
  return { account, accounts, rows, details, fills }
}
