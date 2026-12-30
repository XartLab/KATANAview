// SPDX-License-Identifier: AGPL-3.0-only
import { contractLot, type ContractLot } from './contract-lot'
import { openSourceIds } from '../../connections/connect/connection'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { useDirectory } from '../../connections/sources/data-sources'
import type { Ledger, BookInput } from '@katanaview/ledger'
import { usePanelHost } from '../kit/host'
import { readFills, sellableOf } from './book-sellable'
import { positionStrategies, readIntentStrategies, ownersByOrder } from './attribution'
import {
  readAccounts,
  readLiveOrders,
  readOrders,
  readPositions,
  readSpecs,
  readSummaries,
  readReservationOrders,
} from './ledger-view'
import { snapshotValuation } from './snapshot-valuation'
import { useInstrumentPlaces, useLedgerRead, useOwnQuote, usePrices } from './use-ledger'
import { useMarginViews, type MarginViews } from './use-margin-account'

// 仓位簿的输入（台账里的持仓、在途委托、账户、品种规格，加行情与品种目录）。仓位簿与再平衡台（#337）都从这里取，
// 两张面板的聚合才吃同一份输入，页面上的数不会因为输入不同而分叉。

const readBundle = (ledger: Ledger) => ({
  accounts: readAccounts(ledger),
  positions: readPositions(ledger),
  specs: readSpecs(ledger),
  liveOrders: readLiveOrders(ledger),
  reservationOrders: readReservationOrders(ledger),
  strategyOf: strategyOfPositions(ledger),
})

// 仓位的「策略」视角：这个账户这个品种上最近一张策略单的实例
function strategyOfPositions(ledger: Ledger) {
  const orders = readOrders(ledger)
  return positionStrategies(orders, ownersByOrder(orders, readIntentStrategies(ledger)))
}

const SEP = '\u0000'

/** extra：除了持仓与在途之外还要行情的品种（再平衡台的目标里还没持有的品种）。 */
export function usePositionBookInput(
  extra: readonly string[] = [],
): BookInput & { margins: MarginViews; lotOf: (instrument: string) => ContractLot | null } {
  const host = usePanelHost()
  // 「今天」每分钟换一次（可卖量跟着日期变；跟交易日志的「现在」同样的刷新）
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  const bundle = useLedgerRead(readBundle)
  const fills = useLedgerRead(readFills)
  const extraKey = extra.join(SEP)
  const instruments = useMemo(
    () => [
      ...new Set([
        ...[...bundle.positions, ...bundle.liveOrders].map((entry) => entry.instrument),
        ...bundle.accounts.flatMap((account) => account.venue?.bit?.positions.map((p) => p.symbol) ?? []),
        ...(extraKey === '' ? [] : extraKey.split(SEP)),
      ]),
    ],
    [bundle.accounts, bundle.positions, bundle.liveOrders, extraKey],
  )
  const prices = usePrices(instruments)
  const ownQuote = useOwnQuote()
  const places = useInstrumentPlaces()
  const summaries = useLedgerRead(readSummaries)
  const margins = useMarginViews(host.execution, bundle.accounts, summaries)
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections))
  const directory = useDirectory(connections)
  return useMemo(
    () => ({
      ...bundle,
      margins,
      prices,
      // 回放账户只用回放那一刻的价，跟平仓确认框、回放交易面板同一个价（#336）
      ownQuote,
      valuation: snapshotValuation(bundle.accounts, summaries, margins),
      // 资产类别从品种目录取；目录没连上、查不到的归「其他」
      classOf: (instrument) => directory?.byRef.get(instrument)?.category ?? null,
      lotOf: (instrument) => contractLot(directory?.byRef.get(instrument)),
      // 价格位数：品种目录的精度优先，没有取台账里最小价位
      pricePlaces: (instrument) => places(instrument).price,
      // 可卖（T+1 与挂单占用）：规则跟着品种目录里的品种走，目录没连上就等于持仓
      sellable: sellableOf(fills, bundle.reservationOrders, (ref) => directory?.byRef.get(ref), now),
    }),
    [bundle, prices, ownQuote, summaries, margins, directory, places, fills, now],
  )
}
