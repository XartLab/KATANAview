// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useSyncExternalStore } from 'react'
import { useSelector } from '@tanstack/react-store'
import { engine as engineStore } from '../../connections/service/engine'
import { useNow } from '../../ui/use-now'
import { pickTradeAccount, tradableAccounts } from '../kit/order/trade-accounts'
import { usePanelHost } from '../kit/host'
import { readFills } from '../ledger-tables/book-sellable'
import { accountRows, readSummaries } from '../ledger-tables/ledger-view'
import { usePositionBookInput } from '../ledger-tables/use-book-input'
import { useLedgerRead, useLedgerState } from '../ledger-tables/use-ledger'
import { useMarginAccount } from '../ledger-tables/use-margin-account'
import { marginAccountId } from '../ledger-tables/position-risk'
import { accountDetails, accountFills, selectedAccount } from './account-data'
import { engineMarks } from './engine-pnl'

// 不看引擎账户时不订阅：订阅会开引擎通道
const noSubscribe = () => () => {}

// 账户名会随连接重命名。切换与筛选始终按 ID，列表另保留已归档账户。
// 行情逐笔刷新时，成交不用跟着重排。
export function useAccountData(selectedId: unknown, list: boolean, privacy: boolean) {
  const input = usePositionBookInput()
  const state = useLedgerState()
  const summaries = useLedgerRead(readSummaries)
  const trades = useLedgerRead(readFills)
  const accounts = useMemo(() => input.accounts.filter((a) => a.archivedAt === null), [input.accounts])
  const host = usePanelHost()
  const tradeAccount = useSelector(host.store, (s) => s.prefs.tradeAccount)
  const trading = useSelector(host.execution.store, () =>
    pickTradeAccount(tradableAccounts(host, accounts), tradeAccount),
  )
  const account = selectedAccount(accounts, selectedId, trading)
  const showList = list || !account
  const rows = useMemo(
    () => (showList ? accountRows({ ...input, summaries, state, privacy }) : []),
    [showList, input, summaries, state, privacy],
  )
  const current = showList || privacy ? undefined : account
  const summary = current && summaries.get(current.id)
  const trigger = useMemo(
    () => ({ summary, prices: input.prices, ownQuote: input.ownQuote }),
    [summary, input.prices, input.ownQuote],
  )
  const snapshot = useMarginAccount(host.execution, marginAccountId(current, summary), trigger)
  const engineAccount = current?.external?.provider === 'engine'
  const engineState = useSyncExternalStore(
    engineAccount ? engineStore.subscribe : noSubscribe,
    engineStore.get,
    engineStore.get,
  )
  const now = useNow(1000)
  const marks = current ? engineMarks(current, engineState, now) : null
  // 按内容记忆：时钟每秒走一次，数没变就不重算整张表
  const marksKey = marks && JSON.stringify([marks.current, marks.priceTs, engineState.view?.receivedAt])
  const details = useMemo(
    () => current && accountDetails(input, current, summary, snapshot, marks),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [input, current, summary, snapshot, marksKey],
  )
  const fills = useMemo(() => (current ? accountFills(trades, current.id, current.venue?.bit) : []), [trades, current])
  return { account, accounts, rows, details, fills, engine: marks, follow: trading?.source === 'live' ? null : trading }
}
