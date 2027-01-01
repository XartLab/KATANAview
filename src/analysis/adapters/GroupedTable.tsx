// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import type { SymbolRowActions } from '../functions'
import { useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { groupTitle, type RowGroup } from '../groups'
import type { CellPick, TableColumn, TableRow } from '../table-rows'
import { DataTable, type TableSection } from './DataTable'

/** 组标题行上的进度：取组里第一行的两个字段（例如晋级 8/33）。 */
export type GroupProgress = { label: string; done: string; total: string }

const count = (row: TableRow | undefined, key: string): number | null => {
  const value = row?.[key]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * 分组列表的画法：组标题行（点开合、写组名 · 个数、可选进度）自己画，组里的行交给 DataTable（KatanaUI 的 DataGrid）；
 * 组尾淡的那一段另起一个小标题和一节。组按值从大到小，由调用方排好。
 */
export function GroupedTable({
  columns,
  groups,
  template,
  progress,
  mutedLabel,
  reason,
  onRow,
  rowLabel,
  symbolOf,
  actions,
  pick,
  exchangeZone,
  cn,
}: {
  columns: readonly TableColumn[]
  groups: readonly RowGroup[]
  template?: string
  progress?: GroupProgress
  mutedLabel?: string
  reason?: string | Problem | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  /** 同 DataTable：行的品种编号与宿主给的行操作。 */
  symbolOf?: (row: TableRow) => string | undefined
  actions?: SymbolRowActions
  pick?: CellPick
  /** 同 DataTable：表里的钟点属于哪个交易所时区。 */
  exchangeZone?: string | null
  /** 同 DataTable：A 股的表金额写万 / 亿。 */
  cn?: boolean
}) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const sections: TableSection[] = groups.flatMap((group): TableSection[] => {
    const title = groupTitle(group.value, template)
    const open = !collapsed.has(title)
    const first = group.rows[0] ?? group.muted[0]
    const done = progress ? count(first, progress.done) : null
    const total = progress ? count(first, progress.total) : null
    const head = (
      <div className="kc-an-group kc-an-group-head">
        <Button variant="ghost" aria-expanded={open} onClick={() => toggle(title)}>
          <span className="kc-an-group-chevron" aria-hidden="true" />
          <span className="kc-an-group-title" title={title}>
            {title}
          </span>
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
        </Button>
      </div>
    )
    if (!open) return [{ key: `${title}:head`, title: head, rows: [] }]
    return [
      { key: title, title: head, rows: group.rows },
      ...(group.muted.length > 0
        ? [
            {
              key: `${title}:muted`,
              title: mutedLabel ? (
                <p className="kc-an-subgroup">
                  {mutedLabel} · {group.muted.length}
                </p>
              ) : undefined,
              rows: group.muted,
              muted: true,
            },
          ]
        : []),
    ]
  })
  return (
    <DataTable
      className="kc-an-grouped"
      columns={columns}
      sections={sections}
      reason={reason}
      onRow={onRow}
      symbolOf={symbolOf}
      actions={actions}
      rowLabel={rowLabel}
      pick={pick}
      exchangeZone={exchangeZone}
      cn={cn}
    />
  )
}
