// SPDX-License-Identifier: AGPL-3.0-only
import { Button } from '@katana-ui/react'
import type { ThemeGroup } from '@katanaview/market/cn-theme-groups'
import type { SortSpec } from '@katana-ui/react/blocks'
import { useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import type { Problem } from '../../i18n/problem'
import { cnAmountText, type Stale } from '../format'
import type { SymbolRowActions } from '../functions'
import type { CellPick, TableColumn, TableRow } from '../table-rows'
import { DataTable, type TableSection } from './DataTable'

// 最强题材的池子明细（#3004，复盘吧 Z107「按题材分组或平铺」）：按题材分组时每个题材一个组头（点开合），组头写题材名、家数、最高板、成交额合计；
// 主组的票在前，跨题材的票（第一个题材是别的）另起一段、淡显。平铺时一节。表头能点着排，各组在组里排（DataTable 的 sort）。
// 分组的算法在市场包（cn-theme-groups.ts），这里只把组画成节。
// 应搬到 KatanaUI：DataGrid 已经有分节标题行（rowSection）与组内汇总（sectionAggregates），但分节的表一张表一个滚动区、
// 节标题跨满整行写不下我们的组头读数，也没有「节里再分一段淡的」；KatanaUI 有了这两样后换成一张 DataGrid。

export type ThemePoolGroup = ThemeGroup<TableRow>

export function ThemePoolTable({
  columns,
  groups,
  flat,
  sort,
  onSortChange,
  reason,
  stale,
  empty,
  cn,
  exchangeZone,
  onRow,
  rowLabel,
  symbolOf,
  actions,
  pick,
}: ThemePoolTableProps) {
  const { t } = useLingui()
  // 跨题材那一段的小标题（#3004 评审：「跨题材 · 主归别的题材 · 6」读不懂）：组里有主归这个题材的票时写「另有 N 只…」，
  // 一只都没有（全是别的题材顺带的，如涨停原因里排在后面的行业）时写「这 N 只都…」，免得像是漏了主组。N 为 0 时不出这一段。
  const crossText = (own: number, cross: number) =>
    own > 0 ? t`另有 ${cross} 只主归其他题材，淡显` : t`这 ${cross} 只都主归其他题材，淡显`
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const toggle = (key: string) =>
    setCollapsed((current) => {
      const next = new Set(current)
      if (!next.delete(key)) next.add(key)
      return next
    })
  const sections: TableSection[] = flat
    ? [{ key: 'all', rows: flat }]
    : groups.flatMap((group): TableSection[] => {
        const key = group.theme ?? ''
        const name = group.theme ?? t`没有题材`
        const open = !collapsed.has(key)
        const head = (
          <div className="kc-an-group kc-an-group-head kc-an-pool-head" data-theme={key}>
            <Button variant="ghost" aria-expanded={open} onClick={() => toggle(key)}>
              <span className="kc-an-group-chevron" aria-hidden="true" />
              <span className="kc-an-group-title">{name}</span>
              <span className="kc-an-group-count">{t`${group.count} 只`}</span>
              <span className="kc-an-pool-figures">
                {group.maxBoards !== null && group.maxBoards >= 2 ? (
                  <span className="kc-an-pool-figure is-up">{t`最高 ${group.maxBoards} 板`}</span>
                ) : null}
                <span className="kc-an-pool-figure">
                  {t`成交`}{' '}
                  <span className="kc-an-pool-num">{group.amount === null ? '—' : cnAmountText(group.amount)}</span>
                </span>
              </span>
            </Button>
          </div>
        )
        if (!open) return [{ key: `${key}:head`, title: head, rows: [] }]
        return [
          { key, title: head, rows: group.rows },
          ...(group.cross.length > 0
            ? [
                {
                  key: `${key}:cross`,
                  title: <p className="kc-an-subgroup">{crossText(group.rows.length, group.cross.length)}</p>,
                  rows: group.cross,
                  muted: true,
                },
              ]
            : []),
        ]
      })
  return (
    <DataTable
      className="kc-an-grouped kc-an-pool"
      columns={columns}
      sections={sections}
      reason={reason}
      stale={stale}
      empty={empty}
      cn={cn}
      exchangeZone={exchangeZone}
      onRow={onRow}
      rowLabel={rowLabel}
      symbolOf={symbolOf}
      actions={actions}
      pick={pick}
      sort={sort}
      onSortChange={onSortChange}
    />
  )
}

type ThemePoolTableProps = {
  columns: readonly TableColumn[]
  /** 按题材分好的组（flat 给了就不用）。 */
  groups: readonly ThemePoolGroup[]
  /** 平铺：给了就是一节这些行（筛过、照数据集的次序），不分组。 */
  flat?: readonly TableRow[]
  sort: SortSpec | null
  onSortChange?: (next: SortSpec | null) => void
  reason?: string | Problem | null
  /** 刷新失败、留着上一次的表：表头上写「停在 … · 原因」（同目录的 Table，分组与平铺都要）。 */
  stale?: Stale | null
  empty?: string
  cn?: boolean
  exchangeZone?: string | null
  onRow?: (row: TableRow) => void
  rowLabel?: (row: TableRow) => string
  symbolOf?: (row: TableRow) => string | undefined
  actions?: SymbolRowActions
  pick?: CellPick
}
