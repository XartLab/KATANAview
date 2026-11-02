// SPDX-License-Identifier: AGPL-3.0-only
import { useState } from 'react'
import { groupTitle, type RowGroup } from '../groups'
import { columnScale, type CellPick, type TableColumn, type TableRow } from '../table-rows'
import { TableHeadView } from './TableHeadView'
import { TableRowView } from './TableRowView'
import { type Problem } from '../../i18n/problem'
import { ReasonText } from '../../ui/ReasonText'

/** 组标题行上的进度：取组里第一行的两个字段（例如晋级 8/33）。 */
export type GroupProgress = { label: string; done: string; total: string }

const count = (row: TableRow | undefined, key: string): number | null => {
  const value = row?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 分组列表（#443）：照 TradingView 自选的分组标题行。组按值从大到小，标题行写「组名 · 个数」，可选一个进度，点标题折叠；
 * 组里的行跟表格一样按列画，组尾淡的那一段（mutedLabel）另起一个小标题。取不到时写原因。
 */
export function GroupedListView({
  columns,
  groups,
  template,
  progress,
  mutedLabel,
  reason,
  onRow,
  rowLabel,
  pick,
}: {
  columns: readonly TableColumn[]
  groups: readonly RowGroup[]
  /** 组名的模板，{value} 换成分组的值。 */
  template?: string
  progress?: GroupProgress
  mutedLabel?: string
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  /** 列声明了 channel 的格子点了写通道。 */
  pick?: CellPick
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  if (columns.length === 0) return <p className="kc-an-table-reason">{reason ? <ReasonText reason={reason} /> : '—'}</p>
  const all = groups.flatMap((group) => [...group.rows, ...group.muted])
  const scales = new Map(
    columns.filter((column) => column.item === 'centerBar').map((column) => [column.key, columnScale(all, column.key)]),
  )
  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  return (
    <div className="kc-an-table-wrap">
      <table className="kc-an-table kc-an-grouped">
        <TableHeadView columns={columns} />
        {groups.length === 0 && (
          <tbody>
            <tr className={reason ? 'is-empty is-unavailable' : 'is-empty'}>
              <td colSpan={columns.length}>{reason ? <ReasonText reason={reason} /> : '—'}</td>
            </tr>
          </tbody>
        )}
        {groups.map((group) => {
          const title = groupTitle(group.value, template)
          const open = !collapsed.has(title)
          const first = group.rows[0] ?? group.muted[0]
          const done = progress ? count(first, progress.done) : null
          const total = progress ? count(first, progress.total) : null
          return (
            <tbody key={title}>
              <tr className="kc-an-group">
                <th scope="rowgroup" colSpan={columns.length}>
                  <button type="button" aria-expanded={open} onClick={() => toggle(title)}>
                    <span className="kc-an-group-chevron" aria-hidden="true" />
                    <span className="kc-an-group-title">{title}</span>
                    <span className="kc-an-group-count">· {group.rows.length}</span>
                    {progress && done !== null && total !== null && (
                      <span className="kc-an-group-progress">
                        <span className="kc-an-group-progress-text">
                          {progress.label} {done}/{total}
                        </span>
                        <span className="kc-an-cell-bar" aria-hidden="true">
                          <span style={{ width: `${total > 0 ? Math.min(1, done / total) * 100 : 0}%` }} />
                        </span>
                      </span>
                    )}
                  </button>
                </th>
              </tr>
              {open &&
                group.rows.map((row, i) => (
                  <TableRowView
                    key={i}
                    columns={columns}
                    row={row}
                    scales={scales}
                    onRow={onRow}
                    rowLabel={rowLabel}
                    pick={pick}
                  />
                ))}
              {open && group.muted.length > 0 && mutedLabel && (
                <tr className="kc-an-subgroup">
                  <td colSpan={columns.length}>
                    {mutedLabel} · {group.muted.length}
                  </td>
                </tr>
              )}
              {open &&
                group.muted.map((row, i) => (
                  <TableRowView
                    key={`m${i}`}
                    columns={columns}
                    row={row}
                    scales={scales}
                    muted
                    onRow={onRow}
                    rowLabel={rowLabel}
                    pick={pick}
                  />
                ))}
            </tbody>
          )
        })}
      </table>
    </div>
  )
}
