// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState } from 'react'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/DataTable'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import {
  orderRows,
  readAccounts,
  readOrders,
  readRejectedIntents,
  rejectedIntentRows,
  TABLE_LIMIT,
} from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { orderColumns } from '../ledger-tables/orders-columns'
import { OrderControlsContext, type OrderControls } from '../ledger-tables/order-controls'

// 订单表（目录「表格」组的「订单」，#237）：台账里的委托。已结束的（已成交、已撤、已拒绝、已过期）整行变灰，挂单照常亮着。
// 台账只记已经发生的事：成交导入不带委托；委托由 Agent 补录，挂单只由将来接 API 的账户写。

const readBundle = (ledger: Parameters<typeof readAccounts>[0]) => ({
  accounts: readAccounts(ledger),
  orders: readOrders(ledger),
  rejected: readRejectedIntents(ledger),
})

export function OrdersBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { accounts, orders, rejected } = useLedgerRead(readBundle)
  const places = useInstrumentPlaces()
  const host = usePanelHost()
  const unverified = useSelector(host.execution.store, (state) => state.unverified)
  const rows = useMemo(() => {
    const waiting = new Set(unverified.map((item) => item.orderId))
    return [
      ...orderRows(orders, accounts, places).map((row) => (waiting.has(row.id) ? { ...row, unverified: true } : row)),
      ...rejectedIntentRows(rejected, accounts, places),
    ]
  }, [orders, rejected, accounts, places, unverified])
  useSelector(host.execution.store, (state) => state.version)
  const [failure, setFailure] = useState<string | null>(null)
  const controls: OrderControls = {
    trace: (row) => ctx.openPanelDialog('trace', row.intentId ? { intentId: row.intentId } : { orderId: row.id }),
    canCancel: (row) => {
      const account = accounts.find((item) => item.id === row.accountId)
      return account !== undefined && host.execution.tradable(account)
    },
    cancel: (row) => {
      void host.execution.cancel(row.id).then((result) => {
        setFailure(result.ok ? null : result.message)
      })
    },
  }
  return (
    <LedgerFrame ctx={ctx}>
      {accounts.length === 0 ? (
        <NoAccountsHint ctx={ctx} />
      ) : rows.length === 0 ? (
        <PanelState
          title={t`还没有订单`}
          actions={<Button onClick={() => ctx.openPanelDialog('import')}>{t`导入 CSV…`}</Button>}
        >
          <p>{t`台账只记已经发生的事。补录成交和 CSV 导入不带订单；订单由 Agent 补录，或将来接了 API 的账户写进来。`}</p>
        </PanelState>
      ) : (
        <OrderControlsContext.Provider value={controls}>
          <DataTable
            ctx={ctx}
            columns={orderColumns}
            rows={rows}
            rowId={(row) => row.id}
            label={t`订单表`}
            exportName="orders"
            defaultSort="time:desc"
            rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
            menu={(picked) => [
              {
                type: 'item',
                label: t`追踪这笔单…`,
                disabled: picked.length !== 1,
                onSelect: () => controls.trace(picked[0]),
              },
            ]}
            panelMenu={() => blankEntries(ctx)}
            foot={
              failure || rows.length >= TABLE_LIMIT ? (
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
