// SPDX-License-Identifier: AGPL-3.0-only
import type { SortSpec } from '@katana-ui/react/blocks'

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
