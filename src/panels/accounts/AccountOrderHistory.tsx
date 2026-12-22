// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useCallback, useMemo } from 'react'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { DataTable } from '../kit/table/DataTable'
import type { PanelContext } from '../kit/types'
import { orderRows, readAccounts, rejectedIntentRows, type OrderTableRow } from '../ledger-tables/ledger-view'
import { orderColumnSpecs, orderColumns } from '../ledger-tables/orders-columns'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { readAccountOrders } from './account-order-history'

const specs = orderColumnSpecs.filter((column) => column.id !== 'action')
const columns = orderColumns.filter((column) => column.id !== 'action')

export function AccountOrderHistory({ ctx, accountId }: { ctx: PanelContext; accountId: string }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const unverified = useSelector(host.execution.store, (state) => state.unverified)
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
    const waiting = new Set(unverified.map((item) => item.orderId))
    return [
      ...orderRows(orders, accounts, places, intentStrategy).map((row) =>
        waiting.has(row.id) ? { ...row, unverified: true } : row,
      ),
      ...rejectedIntentRows(rejected, accounts, places),
    ]
  }, [orders, accounts, places, intentStrategy, unverified, rejected])
  if (!rows.length) return <PanelState title={t`还没有订单`} />

  // 两张表有同名列。订单表只保存自己的排序，调宽、重置列都不能动到账户总表。
  const table: PanelContext = {
    ...ctx,
    spec: { ...ctx.spec, columns: specs },
    instance: { ...ctx.instance, config: { ...ctx.instance.config, columns: [] } },
    dispatch: (action) =>
      action.type === 'column' || action.type === 'moveColumn' ? { ok: true } : ctx.dispatch(action),
  }
  return (
    <DataTable<OrderTableRow>
      key={accountId}
      ctx={table}
      columns={columns}
      columnSpecs={specs}
      rows={rows}
      rowId={(row) => row.id}
      label={t`订单表`}
      sortKey="orderSort"
      exportName="orders"
      defaultSort="time:desc"
      rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
      onOpen={(row) => ctx.dispatch({ type: 'symbol', symbol: row.instrument })}
      live
    />
  )
}
