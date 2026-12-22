// SPDX-License-Identifier: AGPL-3.0-only
// 组合沿用 XartLab/KatanaUI 0a7c4963 的 gallery/patterns/position-monitoring.tsx 与
// blocks/positions-table/positions-orders-tabs.tsx（MIT）。库的双页签仅接受仓位和委托，
// 因此用同一组 Tabs 增加成交，账户与权益始终留在外层。
import { useEffect, useMemo, useState } from 'react'
import { t } from '@lingui/core/macro'
import { Tabs, TabsContent, TabsList, TabsTrigger, Tag, ToggleGroup, ToggleGroupItem } from '@katana-ui/react'
import {
  AccountEquity,
  DataGrid,
  OrdersTable,
  PanelFrame,
  PanelFrameBody,
  PanelFrameHeader,
  PositionsTable,
  type GridColumn,
  type GridColumnLayout,
  type SortSpec,
} from '@katana-ui/react/blocks'
import { accountLabels } from './account-labels'
import { useAccountData } from './use-account-data'

// 演示阈值沿用 KatanaUI gallery/pages/account.tsx；本页不读写实盘风控参数。
const thresholds = { warn: 50, danger: 80 }
type Fill = ReturnType<typeof useAccountData>['fills'][number]
const utc = (time: number) => new Date(time).toISOString().slice(0, 19).replace('T', ' ')
function tableLabels() {
  const labels = accountLabels()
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

  return { ...labels, columns, layout }
}

export function AccountPanel({ onAccount }: { onAccount: (id: string) => void }) {
  const { EQUITY_LABELS, POSITIONS_LABELS, ORDERS_LABELS, columns, layout } = useMemo(() => tableLabels(), [])
  const [selected, select] = useState<string | null>(null)
  const [sort, setSort] = useState<SortSpec | null>(null)
  const { account, accounts, equity, positions, orders, fills } = useAccountData(selected)
  const accountId = account?.id
  useEffect(() => {
    if (accountId) onAccount(accountId)
  }, [accountId, onAccount])
  return (
    <PanelFrame focused brackets aria-label={t`交易账户`}>
      <PanelFrameHeader
        heading={t`账户`}
        toolbar={
          <ToggleGroup
            size="sm"
            aria-label={t`切换账户`}
            textClassName="account-code"
            value={accountId ?? null}
            onValueChange={select}
          >
            {accounts.map((item) => (
              <ToggleGroupItem key={item.id} value={item.id}>
                {item.name}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        }
        actions={<Tag>{t`模拟账户 · 保证金估算 · 只读`}</Tag>}
      />
      <PanelFrameBody>
        {equity ? (
          <AccountEquity key={account?.id} {...equity} thresholds={thresholds} labels={EQUITY_LABELS} />
        ) : (
          <div role="status" className="k-pos-empty">
            {account ? t`等待行情估值` : t`暂无模拟账户`}
          </div>
        )}
        <Tabs className="k-pot" defaultValue="positions">
          <TabsList variant="line" aria-label={t`账户明细`}>
            <TabsTrigger value="positions">
              {t`仓位`}
              {equity ? ' ' + positions.length : ''}
            </TabsTrigger>
            <TabsTrigger value="orders">
              {t`订单`} {orders.length}
            </TabsTrigger>
            <TabsTrigger value="fills">
              {t`成交`} {fills.length}
            </TabsTrigger>
          </TabsList>
          <TabsContent value="positions">
            {equity && <PositionsTable positions={positions} labels={POSITIONS_LABELS} />}
          </TabsContent>
          <TabsContent value="orders">
            <OrdersTable orders={orders} labels={ORDERS_LABELS} />
          </TabsContent>
          <TabsContent value="fills">
            <DataGrid
              key={account?.id}
              label={t`账户成交`}
              columns={columns}
              layout={layout}
              rows={fills}
              rowId={(row) => row.id}
              density="relaxed"
              sort={sort}
              onSortChange={setSort}
            />
          </TabsContent>
        </Tabs>
      </PanelFrameBody>
    </PanelFrame>
  )
}
