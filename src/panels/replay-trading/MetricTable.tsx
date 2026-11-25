// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout, type GridRowProps } from '@katana-ui/react/blocks'
import { REPLAY_SIDES } from '@katanaview/ledger'
import { useLingui } from '@lingui/react/macro'
import { translateMessage } from '../../i18n/translate-message'
import type { Cell, MetricRow } from './replay-trading-view'

// 一页指标表：指标 | 全部 | 多头 | 空头（TradingView 的绩效页也是 All / Long / Short 三列）。口径在悬停提示里。
// 表是 @katana-ui/react 的 DataGrid（只读、不排序）：数字文字已经由 replay-trading-view 按币种写好，列用 text 与 tone 接上。

const sideCell = (row: MetricRow, index: number): Cell | null => row.cells[index]

const COLUMNS: readonly GridColumn<MetricRow>[] = [
  { id: 'label', rowHeader: true, text: (row) => row.label },
  ...REPLAY_SIDES.map(([side], index): GridColumn<MetricRow> => ({
    id: side,
    type: 'number',
    text: (row) => sideCell(row, index)?.text ?? '—',
    tone: (row) => {
      const tone = sideCell(row, index)?.tone
      return tone === 'is-up' ? 'up' : tone === 'is-down' ? 'down' : undefined
    },
  })),
]

const rowProps = (row: MetricRow): GridRowProps => ({ 'data-metric': row.id, title: row.hint })

export function MetricTable({
  rows,
  label,
  currency,
}: {
  rows: readonly MetricRow[]
  label: string
  currency: string
}) {
  const { t } = useLingui()
  const layout: GridColumnLayout[] = [
    { id: 'label', label: t`指标（${currency}）`, width: 220, visible: true },
    ...REPLAY_SIDES.map(([side, name]) => ({ id: side, label: translateMessage(name), width: 140, visible: true })),
  ]
  return (
    <DataGrid
      // KatanaUI 0.4.0 起表默认收列（KatanaUI #122）；哪些表收、列怎么排优先级在 #2274 定，先保持原来的横向滚动。
      collapseColumns={false}
      columns={COLUMNS}
      layout={layout}
      rows={rows}
      rowId={(row) => row.id}
      label={label}
      rowProps={rowProps}
      interactive={false}
      ruled
      stretch
      fit
      classNames={{ root: 'kc-rt-grid' }}
    />
  )
}
