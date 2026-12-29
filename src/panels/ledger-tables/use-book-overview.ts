// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useCallback, useMemo } from 'react'
import { dec, type BookLeaf, type Ledger } from '@katanaview/ledger'
import { openSourceIds } from '../../connections/connect/connection'
import { useSearchDirectory } from '../../connections/sources/search-directory'
import { usePanelHost } from '../kit/host'
import {
  accountEquity,
  bookOverview,
  leafValue,
  pickScope,
  scopeOf,
  scopesOf,
  spotUsdRef,
  usdRates,
  type OverviewBy,
} from './book-overview'
import { readAccounts, readSummaries } from './ledger-view'
import { useLedgerRead } from './use-ledger'
import type { MarginViews } from './use-margin-account'
import { usePositionBookInput } from './use-book-input'

const USDT = spotUsdRef('USDT')
const DOLLARS = new Set(['', 'USD', 'USDT', 'USDC'])
const readFiat = (ledger: Ledger) =>
  readAccounts(ledger).some((account) => account.archivedAt === null && !DOLLARS.has(account.currency))
const NONE: readonly string[] = []

/** 仓位簿头部要的：挑出一组账户（模拟、实盘不混），把持仓、委托筛成这一组的，再给算合计的函数。 */
export function useBookOverview(wanted: unknown, split: unknown) {
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  // 有法币账户才去取欧洲央行的日参考价
  const fiat = useLedgerRead(readFiat)
  const directory = useSearchDirectory(connections, fiat)
  // 目录里有 USDT 对美元的现货才订它的价
  const input = usePositionBookInput(useMemo(() => (directory?.byRef.has(USDT) ? [USDT] : NONE), [directory]))
  const summaries = useLedgerRead(readSummaries)
  const by: OverviewBy = split === 'instrument' ? 'instrument' : 'base'

  const { accounts, positions, liveOrders } = input
  const scope = useMemo(() => {
    const holding = new Set(positions.filter((row) => !dec(row.qty).isZero()).map((row) => row.accountId))
    return pickScope(wanted, accounts, holding)
  }, [wanted, accounts, positions])
  const scopes = useMemo(() => scopesOf(accounts), [accounts])
  // 账户表留全的：短码（A、B、C）按建立的先后排，筛了会跟别的面板对不上
  const scoped = useMemo(() => {
    const mine = new Set(accounts.filter((account) => scopeOf(account) === scope).map((account) => account.id))
    return {
      ...input,
      positions: positions.filter((row) => mine.has(row.accountId)),
      liveOrders: liveOrders.filter((row) => mine.has(row.accountId)),
    }
  }, [input, accounts, positions, liveOrders, scope])

  /** 这几个币折美元的价：现货现价、交易所自己报的折算、欧洲央行日参考价。 */
  const ratesOf = useCallback(
    (currencies: readonly string[]) => {
      const usdt = scoped.prices.get(USDT)
      return usdRates({
        currencies,
        accounts: scoped.accounts.filter((account) => account.archivedAt === null && scopeOf(account) === scope),
        spot: new Map(usdt === undefined ? [] : [['USDT', usdt]]),
        quotes: directory?.quotes,
        nameOf: (ref) => directory?.byRef.get(ref)?.name,
      })
    },
    [scoped, scope, directory],
  )

  const overviewOf = useCallback(
    (leaves: readonly BookLeaf[], margins: MarginViews) => {
      const mine = scoped.accounts.filter((account) => account.archivedAt === null && scopeOf(account) === scope)
      const equities = mine.map((account) =>
        accountEquity(account, summaries.get(account.id), margins.get(account.id), leaves),
      )
      const currencies = [
        ...equities.flatMap((row) => (row.amount ? [row.amount.currency] : [])),
        ...leaves.flatMap((leaf) => leafValue(leaf, scoped.specs.get(leaf.instrument))?.currency ?? []),
      ]
      return bookOverview({ leaves, specs: scoped.specs, equities, rates: ratesOf(currencies), by })
    },
    [scoped, scope, summaries, ratesOf, by],
  )
  return { input: scoped, scope, scopes, by, overviewOf, ratesOf, summaries, directory }
}
