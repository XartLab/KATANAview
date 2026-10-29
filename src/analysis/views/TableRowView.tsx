// SPDX-License-Identifier: AGPL-3.0-only
import type { CellPick, TableColumn, TableRow } from '../table-rows'
import { CellView } from './CellView'

/** 表格与分组列表的一行：给了 onRow 的能点、能用回车（分析组件里用来联动品种）；muted 的淡一些。 */
export function TableRowView({
  columns,
  row,
  scales,
  muted,
  onRow,
  rowLabel,
  pick,
}: {
  columns: readonly TableColumn[]
  row: TableRow
  scales: ReadonlyMap<string, number>
  muted?: boolean
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  pick?: CellPick
}) {
  const classes = [onRow ? 'is-link' : '', muted ? 'is-muted' : ''].filter(Boolean).join(' ')
  return (
    <tr
      className={classes || undefined}
      tabIndex={onRow ? 0 : undefined}
      aria-label={onRow && rowLabel ? rowLabel(row) : undefined}
      onClick={onRow ? () => onRow(row) : undefined}
      onKeyDown={
        onRow
          ? (event) => {
              if (event.key === 'Enter') onRow(row)
            }
          : undefined
      }
    >
      {columns.map((column) => (
        <CellView key={column.key} column={column} row={row} scale={scales.get(column.key)} pick={pick} />
      ))}
    </tr>
  )
}
