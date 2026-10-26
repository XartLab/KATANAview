// SPDX-License-Identifier: AGPL-3.0-only
import { formatValue, plainText } from '../format'
import type { TableColumn, TableRow } from '../table-rows'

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
  headOnly,
}: {
  columns: readonly TableColumn[]
  rows: readonly TableRow[]
  reason?: string | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  /** 只画表头：加载态先画真表头，骨架占它下面的行区（#1234）。 */
  headOnly?: boolean
}) {
  if (columns.length === 0) return <p className="kc-an-table-reason">{reason ?? '—'}</p>
  return (
    <div className="kc-an-table-wrap">
      <table className="kc-an-table">
        <thead>
          <tr>
            {columns.map((column) => (
              <th
                key={column.key}
                scope="col"
                className={column.format && column.format !== 'text' ? 'is-num' : undefined}
              >
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        {!headOnly && (
          <tbody>
            {rows.length === 0 && (
              <tr className={reason ? 'is-empty is-unavailable' : 'is-empty'}>
                <td colSpan={columns.length}>{reason ?? '—'}</td>
              </tr>
            )}
            {rows.map((row, i) => (
              <tr
                key={i}
                className={onRow ? 'is-link' : undefined}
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
                {columns.map((column) => {
                  const value = row[column.key]
                  if (!column.format || column.format === 'text')
                    return <td key={column.key}>{value === undefined || value === null ? '—' : plainText(value)}</td>
                  const cell = formatValue(value, column.format, { digits: column.digits, signed: column.signed })
                  return (
                    <td key={column.key} className={`is-num${cell.tone ? ` is-${cell.tone}` : ''}`}>
                      {cell.text}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        )}
      </table>
    </div>
  )
}
