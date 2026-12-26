// SPDX-License-Identifier: AGPL-3.0-only
import type { SortSpec } from '@katana-ui/react/blocks'
import { dec } from '@katanaview/ledger'
import { MAX_COLUMN_WIDTH } from '../config'

// 数据表（DataTable）的排序设置怎么存：面板设置里的一段字「列:asc」或「列:desc」，空字符串是不排。
// 行选择、复制与导出的文字这些纯逻辑在包里（@katana-ui/react/blocks 的 DataGrid，#1869）。

export type { SortSpec }

export function parseSort(value: unknown, known: readonly string[]): SortSpec | null {
  if (typeof value !== 'string') return null
  const [id, direction] = value.split(':')
  if (!known.includes(id) || (direction !== 'asc' && direction !== 'desc')) return null
  return { id, desc: direction === 'desc' }
}

export const formatSort = (sort: SortSpec | null): string => (sort ? `${sort.id}:${sort.desc ? 'desc' : 'asc'}` : '')

type SortColumn<Row> = {
  kind?: 'text' | 'number' | 'time'
  text: (row: Row) => string
  sort?: (row: Row) => string | number | undefined
}

/**
 * 分组行带子行的表（presorted）：只排「头」这一层，子行由调用方跟在头后面。按列的 kind 比（数、时间按十进制数，字按字），
 * 没有值的排最后；同值交给 tie 定序，排序稳定。
 */
export function sortHeads<Row>(
  rows: readonly Row[],
  column: SortColumn<Row> | undefined,
  sort: SortSpec | null,
  tie: (a: Row, b: Row) => number,
): Row[] {
  if (!sort || !column) return [...rows]
  const valueOf = (row: Row) => (column.sort ? column.sort(row) : column.text(row))
  const numeric = column.kind === 'number' || column.kind === 'time'
  return [...rows].sort((a, b) => {
    const x = valueOf(a)
    const y = valueOf(b)
    if ((x === undefined) !== (y === undefined)) return x === undefined ? 1 : -1
    let diff = 0
    if (x !== undefined && y !== undefined)
      diff = numeric ? (dec(String(x)).comparedTo(dec(String(y))) ?? 0) : String(x).localeCompare(String(y))
    return diff !== 0 ? (sort.desc ? -diff : diff) : tie(a, b)
  })
}

/**
 * 数字列放不下时该加到多宽；已经够宽是 null。text 是量出来的字宽，padding 是格子左右内边距，content 是格子里内容实际占的宽（scrollWidth）。
 * 只由内容决定，不在存着的列宽上累加：拖着列宽时格子画的是拖到的宽度、存的是另一个数，累加会每渲染一次加一点，
 * 一路加到上限，差得少时超过 React 一次提交最多 50 层的更新，整个面板报错。
 */
export function fitWidth(cell: { text: number; padding: number; content: number }, width: number): number | null {
  const need = Math.min(MAX_COLUMN_WIDTH, Math.ceil(Math.max(cell.text + cell.padding, cell.content) + 4))
  return need > width ? need : null
}
