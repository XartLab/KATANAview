// SPDX-License-Identifier: AGPL-3.0-only
import { DataGrid, type GridColumn, type GridColumnLayout } from '@katana-ui/react/blocks'
import { useMemo } from 'react'
import { useDisplayZone } from '../../time/use-display-zone'

// 只读的列表表（#1869）：对话框与面板里原来手写的 HTML 表格（table 标签）的小表，换成包里的 DataGrid 的「只读、高度跟着内容走」变体：
// 样子跟数据表一样（行高、表头、等宽数字），不可选、不排序、没有右键菜单；语义是 ARIA table（行、列头、格）。
// 列宽是比例（stretch）：容器比列宽之和宽时按比例撑开。时间列用全局显示时区，时区变了表跟着重画。

export type ListColumn<Row extends object> = GridColumn<Row> & {
  /** 表头上的字。 */
  label: string
  /** 比例宽（像素，容器窄于总和时是最小宽）。 */
  width: number
  align?: 'start' | 'end'
}

const NOOP = () => {}

export function ListTable<Row extends object>({
  label,
  columns,
  rows,
  rowId,
  maxHeight,
  rowClass,
}: {
  /** 屏幕阅读器念的表名。 */
  label: string
  columns: readonly ListColumn<Row>[]
  rows: readonly Row[]
  rowId: (row: Row, index: number) => string
  /** 超过这个高度（像素）出滚动条；省略时不限（高度跟着行数）。 */
  maxHeight?: number
  rowClass?: (row: Row) => string | undefined
}) {
  const zone = useDisplayZone()
  const grid = useMemo(
    () => columns.map(({ label: _label, width: _width, align: _align, ...column }) => column),
    [columns],
  )
  const layout: GridColumnLayout[] = columns.map((column) => ({
    id: column.id,
    label: column.label,
    width: column.width,
    visible: true,
    align: column.align,
  }))
  // getRowId 只给行：同一张表里 id 要唯一，所以按行在数组里的位置做兜底。
  const indexOf = useMemo(() => new Map<Row, number>(rows.map((row, index) => [row, index])), [rows])
  return (
    <DataGrid
      // KatanaUI 0.4.0 起表默认收列（KatanaUI #122）；哪些表收、列怎么排优先级在 #2274 定，先保持原来的横向滚动。
      collapseColumns={false}
      columns={grid as GridColumn<Row>[]}
      layout={layout}
      rows={rows}
      rowId={(row) => rowId(row, indexOf.get(row) ?? 0)}
      label={label}
      sort={null}
      onSortChange={NOOP}
      interactive={false}
      fit
      stretch
      maxHeight={maxHeight}
      rowClass={rowClass}
      timeZone={zone}
    />
  )
}
