// SPDX-License-Identifier: AGPL-3.0-only
import { columnScale, type TableColumn, type TableRow } from '../table-rows'
import { TableHeadView } from './TableHeadView'
import { TableRowView } from './TableRowView'

/**
 * 表格：一行一个对象，列按 columns 取、按格式写。给了 onRow 的行能点（也能用回车）：分析组件里用来联动品种。
 * 取不到时（reason）表头照样在，表身一行写原因；连列都没有时只写原因。
 * 表头与行的样子照自选面板（OpenMarket 的 Watchlist）。
 */
export function TableView({
  columns,
  rows,
  reason,
  onRow,
  rowLabel,
}: {
  columns: readonly TableColumn[]
  rows: readonly TableRow[]
  reason?: string | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
}) {
  if (columns.length === 0) return <p className="kc-an-table-reason">{reason ?? '—'}</p>
  const scales = new Map(
    columns
      .filter((column) => column.item === 'centerBar')
      .map((column) => [column.key, columnScale(rows, column.key)]),
  )
  return (
    <div className="kc-an-table-wrap">
      <table className="kc-an-table">
        <TableHeadView columns={columns} />
        <tbody>
          {rows.length === 0 && (
            <tr className={reason ? 'is-empty is-unavailable' : 'is-empty'}>
              <td colSpan={columns.length}>{reason ?? '—'}</td>
            </tr>
          )}
          {rows.map((row, i) => (
            <TableRowView key={i} columns={columns} row={row} scales={scales} onRow={onRow} rowLabel={rowLabel} />
          ))}
        </tbody>
      </table>
    </div>
  )
}
