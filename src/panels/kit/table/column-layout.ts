// SPDX-License-Identifier: AGPL-3.0-only
import type { ColumnState } from '../types'

// 画在 canvas 上的表格（市场深度、逐笔成交带……）怎么分列：列的宽度设置当比例，铺满给定宽度；隐藏的、不认识的列不占地方。

export type LaidColumn<T extends string> = { id: T; x: number; width: number }

export function layoutColumns<T extends string>(
  columns: readonly ColumnState[],
  width: number,
  ids: readonly T[],
): LaidColumn<T>[] {
  const visible = columns.filter((column) => column.visible && (ids as readonly string[]).includes(column.id))
  const total = visible.reduce((sum, column) => sum + column.width, 0)
  let x = 0
  return visible.map((column) => {
    const span = total > 0 ? (column.width / total) * width : 0
    const out = { id: column.id as T, x, width: span }
    x += span
    return out
  })
}
