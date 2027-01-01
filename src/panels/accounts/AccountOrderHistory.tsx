// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { OrderControlsContext, type OrderControls } from '../ledger-tables/order-controls'
import { useCallback, useMemo, useState } from 'react'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import { OrderProgressTable } from '../ledger-tables/OrderProgressTable'
import type { PanelContext } from '../kit/types'
import { markOrderRows, orderRows, readAccounts, rejectedIntentRows } from '../ledger-tables/ledger-view'
import { orderColumnSpecs, orderColumns, sliceColumnSpecs } from '../ledger-tables/orders-columns'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { cancelCurrentOrder } from './cancel-order'
import { readAccountOrders } from './account-order-history'

const specs = orderColumnSpecs.filter((column) => column.id !== 'action')
const columns = orderColumns.filter((column) => column.id !== 'action')

export function AccountOrderHistory({
  ctx,
  accountId,
  current = false,
}: {
  ctx: PanelContext
  accountId: string
  current?: boolean
}) {
  const { t } = useLingui()
  const host = usePanelHost()
  const unverified = useSelector(host.execution.store, (state) => state.unverified)
  const stalled = useSelector(host.execution.store, (state) => state.stalled)
  const places = useInstrumentPlaces()
  const read = useCallback(
    (ledger: Ledger) => ({
      accounts: readAccounts(ledger).filter((account) => account.id === accountId),
      ...readAccountOrders(ledger, accountId),
    }),
    [accountId],
  )
  const { accounts, orders, rejected, intentStrategy } = useLedgerRead(read)
  const rows = useMemo(() => {
    return [
      ...markOrderRows(orderRows(orders, accounts, places, intentStrategy), { unverified, stalled }),
      ...rejectedIntentRows(rejected, accounts, places),
    ]
  }, [orders, accounts, places, intentStrategy, unverified, stalled, rejected])
  const [failure, setFailure] = useState<string | null>(null)
  const [canceling, setCanceling] = useState<ReadonlySet<string>>(() => new Set())
  const connected = useSelector(host.execution.store, (state) => state.connected)
  const controls: OrderControls = {
    trace: (row) => ctx.openPanelDialog('trace', row.intentId ? { intentId: row.intentId } : { orderId: row.id }),
    canCancel: (row) => connected && !canceling.has(row.id) && !!accounts[0] && host.execution.tradable(accounts[0]),
    cancel: (row) => {
      void cancelCurrentOrder(host, accountId, row.id, (busy) => {
        setCanceling((ids) => {
          const next = new Set(ids)
          if (busy) next.add(row.id)
          else next.delete(row.id)
          return next
        })
      }).then(setFailure)
    },
  }
  const actions = current || rows.some((row) => row.slice)
  if (!rows.length) return <PanelState title={t`还没有订单`} />

  return (
    <OrderControlsContext.Provider value={controls}>
      {failure && <p role="alert">{failure}</p>}
      <OrderProgressTable
        key={accountId}
        ctx={ctx}
        fixedLayout
        columns={actions ? orderColumns : columns}
        columnSpecs={actions ? sliceColumnSpecs : specs}
        rows={current ? rows.filter((row) => !row.ended) : rows}
        rowId={(row) => row.id}
        label={t`订单表`}
        sortKey="orderSort"
        exportName="orders"
        defaultSort="time:desc"
        rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
        onOpen={(row) => openSymbolOnChart(ctx, host, row.instrument)}
        live
      />
    </OrderControlsContext.Provider>
  )
}
