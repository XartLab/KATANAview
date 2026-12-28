// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo } from 'react'
import { useLingui } from '@lingui/react/macro'
import type { Account, Order } from '@katanaview/ledger'
import { DataTable } from '../kit/table/DataTable'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { orderRows } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { readIntentStrategies } from '../ledger-tables/attribution'
import { ORDERS_SORT, ordersColumns, ordersColumnSpecs } from '../ledger-tables/journal-columns'

// 委托页（照 ATAS X Trading Journal 的 Orders 页，#232 实测）：台账里的原始委托记录，用来核对。列和「订单」表同一套
// （orders/orders-columns.tsx）。委托没有剧本，剧本过滤对这一页不起作用。

export function OrdersPage({
  ctx,
  orders,
  accounts,
}: {
  ctx: PanelContext
  orders: readonly Order[]
  accounts: readonly Account[]
}) {
  const { t } = useLingui()
  const places = useInstrumentPlaces()
  const intentStrategy = useLedgerRead(readIntentStrategies)
  const rows = useMemo(
    () => orderRows(orders, accounts, places, intentStrategy),
    [orders, accounts, places, intentStrategy],
  )
  if (rows.length === 0) return <PanelState title={t`没有订单记录`} />
  return (
    <DataTable
      ctx={ctx}
      columns={ordersColumns}
      columnSpecs={ordersColumnSpecs}
      sortKey="sortOrders"
      rows={rows}
      rowId={(row) => row.id}
      label={t`订单表`}
      exportName="orders"
      defaultSort={ORDERS_SORT}
      rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
    />
  )
}
