// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 2026-12-22 移自 design/account-board/AccountPanel.tsx，改编自 XartLab/KatanaUI 0a7c4963 的
// gallery/patterns/position-monitoring.tsx 与 blocks/positions-table/positions-orders-tabs.tsx。
// Copyright (c) 2026 Curry，许可见 design/account-board/LICENSE-katanaui。
import { useState, type ReactNode } from 'react'
import { useLingui } from '@lingui/react/macro'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@katana-ui/react'
import {
  AccountEquity,
  DataGrid,
  OrdersTable,
  PositionsTable,
  type GridColumn,
  type GridColumnLayout,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { formatMoneyAmount, formatPrice } from '@katanaview/ledger'
import type { PanelContext } from '../kit/types'
import { accountLabels } from './account-labels'
import type { accountDetails, accountFills } from './account-data'

// 白板读数和 KatanaUI gallery/pages/account.tsx 的展示阈值。只对模拟保证金占用率标档，不作用于实盘风控。
const thresholds = { warn: 50, danger: 80 }
type Fill = ReturnType<typeof accountFills>[number]
const utc = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')

export function AccountPanel({
  ctx,
  details,
  fills,
  journal,
}: {
  ctx: PanelContext
  details: ReturnType<typeof accountDetails>
  fills: Fill[]
  journal?: () => ReactNode
}) {
  const { t } = useLingui()
  const labels = accountLabels()
  const [sort, setSort] = useState<SortSpec | null>(null)
  const { equity, positions, orders } = details
  const amount = (value: number) => (Number.isFinite(value) ? formatMoneyAmount(String(value), equity.currency) : '—')
  const columns: GridColumn<Fill>[] = [
    { id: 'symbol', type: 'symbol', value: (row) => row.symbol },
    { id: 'side', type: 'side', value: (row) => row.side, format: { labels: labels.ORDERS_LABELS.side } },
    { id: 'price', type: 'price', value: (row) => row.price, text: (row) => row.price },
    { id: 'quantity', type: 'quantity', value: (row) => row.quantity, text: (row) => row.quantity },
    { id: 'fees', value: (row) => row.fees },
    { id: 'time', type: 'time', value: (row) => row.time, text: (row) => utc(row.time) },
  ]
  const layout: GridColumnLayout[] = [
    { id: 'symbol', label: t`品种`, width: 176, visible: true },
    { id: 'side', label: t`方向`, width: 88, visible: true },
    { id: 'price', label: t`成交价`, width: 160, visible: true, align: 'end' },
    { id: 'quantity', label: t`成交数量`, width: 144, visible: true, align: 'end' },
    { id: 'fees', label: t`手续费`, width: 160, visible: true, align: 'end' },
    { id: 'time', label: t`成交时间（UTC）`, width: 224, visible: true, align: 'end' },
  ]
  const tab = String(ctx.settings.accountTab)
  return (
    <>
      <AccountEquity {...equity} formatAmount={amount} thresholds={thresholds} labels={labels.EQUITY_LABELS} />
      <Tabs
        className="k-pot"
        value={tab}
        onValueChange={(value) => ctx.dispatch({ type: 'set', key: 'accountTab', value })}
      >
        <TabsList variant="line" aria-label={t`账户明细`}>
          <TabsTrigger value="positions">
            {t`仓位`} {positions.length}
          </TabsTrigger>
          <TabsTrigger value="orders">
            {t`订单`} {orders.length}
          </TabsTrigger>
          <TabsTrigger value="fills">
            {t`成交`} {fills.length}
          </TabsTrigger>
          {journal && <TabsTrigger value="journal">{t`交易日志`}</TabsTrigger>}
        </TabsList>
        <TabsContent value="positions">
          <PositionsTable
            positions={positions}
            labels={labels.POSITIONS_LABELS}
            formatAmount={amount}
            formatPrice={(value, p) =>
              Number.isFinite(value) ? formatPrice(String(value), p.pricePrecision ?? null) : '—'
            }
            hideTotals={positions.some((p) => p.margin === null || !Number.isFinite(p.unrealizedPnl))}
          />
        </TabsContent>
        <TabsContent value="orders">
          <OrdersTable orders={orders} labels={labels.ORDERS_LABELS} />
        </TabsContent>
        <TabsContent value="fills">
          {fills.length === 0 ? (
            <p role="status" className="k-pos-empty">{t`还没有成交`}</p>
          ) : (
            <DataGrid
              label={t`账户成交`}
              columns={columns}
              layout={layout}
              rows={fills}
              rowId={(row) => row.id}
              density="relaxed"
              sort={sort}
              onSortChange={setSort}
            />
          )}
        </TabsContent>
        {journal && <TabsContent value="journal">{tab === 'journal' && journal()}</TabsContent>}
      </Tabs>
    </>
  )
}
