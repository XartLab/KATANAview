// SPDX-License-Identifier: AGPL-3.0-only
// BIT 只读快照可能没有报单时间、委托类型，不能把缺项写成 0 或市价再交给 OrdersTable。
import { useState } from 'react'
import { useTableDensity } from '../../analysis/adapters/density'
import { useLingui } from '@lingui/react/macro'
import { DataGrid, type GridColumn, type GridColumnLayout, type SortSpec } from '@katana-ui/react/blocks'
import { formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { zoneShort } from '../../time/zone'
import type { bitOrders } from './account-data'
import { accountLabels } from './account-labels'

type Row = ReturnType<typeof bitOrders>[number]
const when = (time?: number | null) => (time == null ? '—' : formatDateTime(time))

export function BitOrders({ rows, onOpen }: { rows: Row[]; onOpen: (row: Row) => void }) {
  const { t } = useLingui()
  const zone = zoneShort(useDisplayZone())
  const [sort, setSort] = useState<SortSpec | null>(null)
  const density = useTableDensity()
  if (!rows.length) return <p role="status" className="k-pos-empty">{t`没有委托`}</p>
  const labels = accountLabels(zone).ORDERS_LABELS
  const types = { market: t`市价`, limit: t`限价`, stop: t`止损市价`, stop_limit: t`止损限价` }
  const states = {
    pending: t`待处理`,
    working: t`挂单`,
    partial: t`部分成交`,
    filled: t`已成交`,
    canceled: t`已撤销`,
    rejected: t`已拒绝`,
    expired: t`已过期`,
    unknown: t`未知`,
  }
  const columns: GridColumn<Row>[] = [
    { id: 'symbol', type: 'symbol', value: (r) => r.symbol },
    { id: 'side', type: 'side', value: (r) => r.side, format: { labels: labels.side } },
    { id: 'state', value: (r) => states[r.state] },
    { id: 'type', value: (r) => (r.type === null ? '—' : types[r.type]) },
    { id: 'price', type: 'price', value: (r) => r.price, text: (r) => r.price ?? '—' },
    { id: 'qty', type: 'quantity', value: (r) => r.qty, text: (r) => r.qty },
    { id: 'filled', type: 'quantity', value: (r) => r.filledQty, text: (r) => r.filledQty },
    { id: 'average', type: 'price', value: (r) => r.avgPrice, text: (r) => r.avgPrice ?? '—' },
    { id: 'created', type: 'time', value: (r) => r.createdAt ?? null, text: (r) => when(r.createdAt) },
    { id: 'updated', type: 'time', value: (r) => r.updatedAt ?? null, text: (r) => when(r.updatedAt) },
    { id: 'id', value: (r) => r.id },
  ]
  const layout: GridColumnLayout[] = [
    { id: 'symbol', label: t`品种`, width: 128, visible: true },
    { id: 'side', label: t`方向`, width: 72, visible: true },
    { id: 'state', label: t`状态`, width: 110, visible: true },
    { id: 'type', label: t`类型`, width: 110, visible: true },
    { id: 'price', label: t`委托价`, width: 110, visible: true, align: 'end' },
    { id: 'qty', label: t`委托数量`, width: 110, visible: true, align: 'end' },
    { id: 'filled', label: t`成交数量`, width: 110, visible: true, align: 'end' },
    { id: 'average', label: t`成交均价`, width: 110, visible: true, align: 'end' },
    { id: 'created', label: t`委托时间（${zone}）`, width: 176, visible: true, align: 'end' },
    { id: 'updated', label: t`更新时间（${zone}）`, width: 176, visible: true, align: 'end' },
    { id: 'id', label: t`委托编号`, width: 176, visible: true },
  ]
  return (
    <DataGrid
      label={t`BIT 委托`}
      columns={columns}
      layout={layout}
      rows={rows}
      rowId={(r) => r.id}
      onOpen={onOpen}
      density={density === 'compact' ? 'compact' : 'relaxed'}
      sort={sort}
      onSortChange={setSort}
    />
  )
}
