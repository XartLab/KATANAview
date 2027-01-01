// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { OrderProgressTable } from '../ledger-tables/OrderProgressTable'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { openSymbolOnChart } from '../kit/symbol/open-symbol-on-chart'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { useToday } from '../ledger-tables/use-today'
import { scopeKey } from '../ledger-tables/today-model'
import type { Account, Intent, Order } from '@katanaview/ledger'
import {
  allRejectedIntents,
  markOrderRows,
  orderRows,
  readAccounts,
  readOrders,
  readRejectedIntents,
  rejectedIntentRows,
  TABLE_LIMIT,
} from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { orderColumns, sliceColumnSpecs } from '../ledger-tables/orders-columns'
import { OrderControlsContext, type OrderControls } from '../ledger-tables/order-controls'
import { filterByOwner, ownerKey, readIntentStrategies, orderOwner, intentOwner } from '../ledger-tables/attribution'
import { StrategyBar } from '../ledger-tables/StrategyBar'

// 订单表（目录「表格」组的「订单」，#237）：台账里的委托。已结束的（已成交、已撤、已拒绝、已过期）整行变灰，挂单照常亮着。
// 台账只记已经发生的事：成交导入不带委托；委托由 Agent 补录，挂单只由将来接 API 的账户写。

const readBundle = (ledger: Parameters<typeof readAccounts>[0]) => ({
  accounts: readAccounts(ledger),
  orders: readOrders(ledger),
  rejected: readRejectedIntents(ledger),
  intentStrategy: readIntentStrategies(ledger),
})

export function OrdersBody({ ctx }: { ctx: PanelContext }) {
  return ctx.settings.todayView ? <TodayOrders ctx={ctx} /> : <AllOrders ctx={ctx} />
}

function AllOrders({ ctx }: { ctx: PanelContext }) {
  const bundle = useLedgerRead(readBundle)
  return <OrderTable ctx={ctx} {...bundle} />
}

function TodayOrders({ ctx }: { ctx: PanelContext }) {
  const { data, window, selected, dim } = useToday(ctx)
  const rejected = useLedgerRead(allRejectedIntents)
  const ids = new Set(data.accounts.map((a) => a.id))
  const orders = data.orders.filter(
    (o) =>
      window.includes(o.createdAt) &&
      (!selected || scopeKey(dim, o.instrument, ownerKey(orderOwner(o, data.intentStrategy))) === selected),
  )
  const refusals = rejected.filter(
    (r) =>
      ids.has(r.accountId) &&
      window.includes(r.time) &&
      (!selected || scopeKey(dim, r.instrument, ownerKey(intentOwner(r))) === selected),
  )
  return (
    <OrderTable
      ctx={ctx}
      accounts={data.accounts}
      orders={orders}
      rejected={refusals}
      intentStrategy={data.intentStrategy}
    />
  )
}

function OrderTable({
  ctx,
  accounts,
  orders,
  rejected,
  intentStrategy,
}: {
  ctx: PanelContext
  accounts: readonly Account[]
  orders: readonly Order[]
  rejected: readonly Intent[]
  intentStrategy: ReadonlyMap<string, string | null>
}) {
  const { t } = useLingui()
  const today = !!ctx.settings.todayView
  const places = useInstrumentPlaces()
  const host = usePanelHost()
  const unverified = useSelector(host.execution.store, (state) => state.unverified)
  const stalled = useSelector(host.execution.store, (state) => state.stalled)
  const rows = useMemo(() => {
    return [
      ...markOrderRows(orderRows(orders, accounts, places, intentStrategy), { unverified, stalled }),
      ...rejectedIntentRows(rejected, accounts, places),
    ]
  }, [orders, rejected, accounts, places, unverified, stalled, intentStrategy])
  const owner = !today && typeof ctx.settings.strategy === 'string' ? ctx.settings.strategy : ''
  const shown = useMemo(() => filterByOwner(rows, owner), [rows, owner])
  useSelector(host.execution.store, (state) => state.version)
  const [failure, setFailure] = useState<string | null>(null)
  const controls: OrderControls = {
    trace: (row) => ctx.openPanelDialog('trace', row.intentId ? { intentId: row.intentId } : { orderId: row.id }),
    canCancel: (row) => {
      const account = accounts.find((item) => item.id === row.accountId)
      return !today && account !== undefined && host.execution.tradable(account)
    },
    cancel: (row) => {
      void host.execution.cancel(row.id).then((result) => {
        setFailure(result.ok ? null : result.message)
      })
    },
  }
  return (
    <LedgerFrame ctx={ctx} strip={!today}>
      {accounts.length === 0 ? (
        <NoAccountsHint ctx={ctx} />
      ) : rows.length === 0 ? (
        <PanelState title={t`还没有订单`} />
      ) : (
        <OrderControlsContext.Provider value={controls}>
          {!today && <StrategyBar ctx={ctx} rows={rows} value={owner} />}
          <OrderProgressTable
            // 换筛选时整张表重挂：live 只把真新来的行当新行，切回「全部」时别的策略的行不该一起亮
            key={owner}
            ctx={ctx}
            columns={orderColumns}
            columnSpecs={shown.some((row) => row.slice) ? sliceColumnSpecs : undefined}
            rows={shown}
            rowId={(row) => row.id}
            label={t`订单表`}
            live
            exportName="orders"
            defaultSort="time:desc"
            rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
            menu={(picked) => [
              {
                type: 'item',
                label: t`在图上打开`,
                disabled: picked.length !== 1,
                onSelect: () => {
                  const result = openSymbolOnChart(ctx, host, picked[0].instrument)
                  setFailure(result.ok ? null : result.message)
                },
              },
              {
                type: 'item',
                label: t`追踪这笔单…`,
                disabled: picked.length !== 1,
                onSelect: () => controls.trace(picked[0]),
              },
            ]}
            panelMenu={() => blankEntries(ctx)}
            foot={
              failure || (!today && rows.length >= TABLE_LIMIT) ? (
                <>
                  {failure && <span role="alert">{failure} </span>}
                  {rows.length >= TABLE_LIMIT && t`${plural(TABLE_LIMIT, { other: '只显示最新的 # 个订单。' })}`}
                </>
              ) : undefined
            }
          />
        </OrderControlsContext.Provider>
      )}
    </LedgerFrame>
  )
}
