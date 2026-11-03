// SPDX-License-Identifier: AGPL-3.0-only
import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import { useMemo } from 'react'
import { Button } from '../../ui/Button'
import { DataTable } from '../kit/DataTable'
import { PanelState } from '../kit/PanelState'
import type { PanelContext } from '../kit/types'
import { LedgerFrame, NoAccountsHint } from '../ledger-tables/LedgerFrame'
import { blankEntries } from '../ledger-tables/ledger-tools'
import { orderRows, readAccounts, readOrders, TABLE_LIMIT } from '../ledger-tables/ledger-view'
import { useInstrumentPlaces, useLedgerRead } from '../ledger-tables/use-ledger'
import { orderColumns } from '../ledger-tables/orders-columns'

// 订单表（目录「表格」组的「订单」，#237）：台账里的委托。已结束的（已成交、已撤、已拒绝、已过期）整行变灰，挂单照常亮着。
// 台账只记已经发生的事：成交导入不带委托；委托由 Agent 补录，挂单只由将来接 API 的账户写。

const readBundle = (ledger: Parameters<typeof readAccounts>[0]) => ({
  accounts: readAccounts(ledger),
  orders: readOrders(ledger),
})

export function OrdersBody({ ctx }: { ctx: PanelContext }) {
  const { t } = useLingui()
  const { accounts, orders } = useLedgerRead(readBundle)
  const places = useInstrumentPlaces()
  const rows = useMemo(() => orderRows(orders, accounts, places), [orders, accounts, places])
  return (
    <LedgerFrame ctx={ctx}>
      {accounts.length === 0 ? (
        <NoAccountsHint />
      ) : rows.length === 0 ? (
        <PanelState
          title={t`还没有订单`}
          actions={<Button onClick={() => ctx.openPanelDialog('import')}>{t`导入 CSV…`}</Button>}
        >
          <p>{t`台账只记已经发生的事。补录成交和 CSV 导入不带订单；订单由 Agent 补录，或将来接了 API 的账户写进来。`}</p>
        </PanelState>
      ) : (
        <DataTable
          ctx={ctx}
          columns={orderColumns}
          rows={rows}
          rowId={(row) => row.id}
          label={t`订单表`}
          exportName="orders"
          defaultSort="time:desc"
          rowClass={(row) => (row.ended ? 'is-ended' : undefined)}
          panelMenu={() => blankEntries(ctx)}
          foot={
            rows.length >= TABLE_LIMIT ? (
              <>{t`${plural(TABLE_LIMIT, { other: '只显示最新的 # 个订单。' })}`}</>
            ) : undefined
          }
        />
      )}
    </LedgerFrame>
  )
}
