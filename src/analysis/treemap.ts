// SPDX-License-Identifier: AGPL-3.0-only
import { hierarchy, treemap, treemapSquarify } from 'd3-hierarchy'
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 市场热图的排布（#443）：照 TradingView 股票市场热图，一格一只票，面积按「大小来自」的字段（不给就一样大），
// 按分组字段（板块）先分块、块头留一条写板块名。排布用 d3-hierarchy 的 squarify（ISC），不自己写。纯函数。

export const TREEMAP_W = 1000
export const TREEMAP_H = 600
/** 板块头那一条有多高（排布单位）。 */
const HEAD = 28

export type TreemapCell = { row: TableRow; x0: number; y0: number; x1: number; y1: number }
export type TreemapGroup = { name: string; x0: number; y0: number; x1: number; y1: number; cells: TreemapCell[] }

type Node = { name: string; row?: TableRow; children?: Node[] }

const sizeOf = (row: TableRow | undefined, field: string | null): number => {
  if (!row) return 0
  if (!field) return 1
  const value = row[field]
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0
}

/** group 为 null 时不分组：整张一块。大小是 0 或没有的票不画。 */
export function layoutTreemap(rows: readonly TableRow[], size: string | null, group: string | null): TreemapGroup[] {
  const buckets = new Map<string, TableRow[]>()
  for (const row of rows) {
    if (sizeOf(row, size) <= 0) continue
    const key = group ? plainText(row[group]) || '—' : ''
    const list = buckets.get(key) ?? []
    list.push(row)
    buckets.set(key, list)
  }
  const root = hierarchy<Node>({
    name: '',
    children: [...buckets].map(([name, list]) => ({ name, children: list.map((row) => ({ name, row })) })),
  })
    .sum((node) => sizeOf(node.row, size))
    .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
  const laid = treemap<Node>()
    .tile(treemapSquarify)
    .size([TREEMAP_W, TREEMAP_H])
    .paddingInner(2)
    .paddingTop((node) => (group && node.depth === 1 ? HEAD : 0))(root)
  return (laid.children ?? []).map((node) => ({
    name: node.data.name,
    x0: node.x0,
    y0: node.y0,
    x1: node.x1,
    y1: node.y1,
    cells: (node.children ?? []).map((leaf) => ({
      row: leaf.data.row!,
      x0: leaf.x0,
      y0: leaf.y0,
      x1: leaf.x1,
      y1: leaf.y1,
    })),
  }))
}

/** 颜色档：涨跌幅（小数）按 ±limit 分成 −3 到 +3 七档（照 TradingView 热图底部的色例），没有数是 null。 */
export function colorStep(value: unknown, limit = 0.03): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null
  const step = Math.round((value / limit) * 3)
  return Math.max(-3, Math.min(3, step))
}
