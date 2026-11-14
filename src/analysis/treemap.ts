// SPDX-License-Identifier: AGPL-3.0-only
import { layoutTreemap as layout, type TreemapBlock } from '@katana-ui/react'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 市场热图的排布（#443）：照 TradingView 股票市场热图，一格一只票，面积按「大小来自」的字段（不给就一样大），
// 按分组字段（板块）先分块、块头留一条写板块名。排布与颜色档本身在 @katana-ui/react（#1884 提进去，用 d3-hierarchy 的 squarify，ISC）；
// 这里只把表格的行接成排布的项。

export { colorStep, TREEMAP_H, TREEMAP_W } from '@katana-ui/react'
export type TreemapGroup = TreemapBlock<TableRow>

const sizeOf = (row: TableRow, field: string | null): number => {
  if (!field) return 1
  const value = row[field]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** group 为 null 时不分组：整张一块。大小是 0 或没有的票不画。 */
export function layoutTreemap(rows: readonly TableRow[], size: string | null, group: string | null): TreemapGroup[] {
  return layout(
    rows.map((row) => ({ data: row, size: sizeOf(row, size), group: group ? plainText(row[group]) || '—' : '' })),
    group !== null,
  )
}
