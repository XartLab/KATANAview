// SPDX-License-Identifier: AGPL-3.0-only
import { Fragment } from 'react'
import { formatDate } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { StaleNote } from '../../ui/StaleNote'
import { formatValue, plainText, type Stale } from '../format'
import type { TableColumn, TableRow } from '../table-rows'

/** toneVs：这一格比同一行的另一个数大是涨色、小是跌色，相等、缺一个或不是数不上色。 */
function toneAgainst(value: unknown, other: unknown): 'up' | 'down' | undefined {
  if (typeof value !== 'number' || typeof other !== 'number' || !Number.isFinite(value) || !Number.isFinite(other))
    return undefined
  return value > other ? 'up' : value < other ? 'down' : undefined
}

/**
 * 表格：一行一个对象，列按 columns 取、按格式写。给了 onRow 的行能点（也能用回车）：分析组件里用来联动品种。
 * 取不到时（reason）表头照样在，表身一行写原因；连列都没有时只写原因。
 * 表头与行的样子照自选面板（OpenMarket 的 Watchlist）。
 * groupBy 是一个毫秒时间戳字段：行要已经按它排好，每到新的一天（按显示时区）插一行日期，经济日历按日分组用它（#634）。
 * empty 是没有行也没有原因时表身写的话（默认「—」）。
 */
export function TableView({
  columns,
  rows,
  reason,
  stale,
  onRow,
  rowLabel,
  groupBy,
  empty,
  headOnly,
}: {
  columns: readonly TableColumn[]
  rows: readonly TableRow[]
  reason?: string | null
  /** 表是停住的（最后一次的结果）：表上面写停在什么时候和为什么。 */
  stale?: Stale | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  groupBy?: string
  empty?: string
  /** 只画表头：加载态先画真表头，骨架占它下面的行区（#1234）。 */
  headOnly?: boolean
}) {
  const zone = useDisplayZone()
  if (columns.length === 0) return <p className="kc-an-table-reason">{reason ?? '—'}</p>
  return (
    <div className="kc-an-table-wrap">
      {stale && <StaleNote className="is-inline" at={stale.at} reason={stale.reason} />}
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
                <td colSpan={columns.length}>{reason ?? (empty || '—')}</td>
              </tr>
            )}
            {rows.map((row, i) => {
              const stamp = groupBy ? row[groupBy] : undefined
              const day = typeof stamp === 'number' && Number.isFinite(stamp) ? formatDate(stamp, zone) : null
              const before = groupBy ? rows[i - 1]?.[groupBy] : undefined
              const previousDay =
                typeof before === 'number' && Number.isFinite(before) ? formatDate(before, zone) : null
              return (
                <Fragment key={i}>
                  {day !== null && day !== previousDay && (
                    <tr className="kc-an-table-group">
                      <th scope="colgroup" colSpan={columns.length}>
                        {day}
                      </th>
                    </tr>
                  )}
                  <tr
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
                      if (!column.format || column.format === 'text') {
                        const text = plainText(value)
                        return (
                          <td key={column.key}>
                            {value === undefined || value === null ? '—' : (column.map?.[text] ?? text)}
                          </td>
                        )
                      }
                      const cell = formatValue(value, column.format, { digits: column.digits, signed: column.signed })
                      const unit = column.unitKey ? row[column.unitKey] : undefined
                      const text =
                        typeof value === 'number' && typeof unit === 'string' ? `${cell.text}${unit}` : cell.text
                      const tone = column.toneVs ? toneAgainst(value, row[column.toneVs]) : cell.tone
                      return (
                        <td key={column.key} className={`is-num${tone ? ` is-${tone}` : ''}`}>
                          {text}
                        </td>
                      )
                    })}
                  </tr>
                </Fragment>
              )
            })}
          </tbody>
        )}
      </table>
    </div>
  )
}
