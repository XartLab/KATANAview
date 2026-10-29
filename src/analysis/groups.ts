// SPDX-License-Identifier: AGPL-3.0-only
import { plainText } from './format'
import type { TableRow } from './table-rows'

// 分组列表的分组（#443）：照 TradingView 自选的分组标题行，按一个字段分组，组按值从大到小（数比数，别的比文字，没有值的组排最后）。
// 组里可以再分一段「淡的」（例如连板梯队里没接上的）：按一个字段的值挑出来放在组尾。纯函数。

export type RowGroup = {
  /** 分组字段的值；没有值的行归到 null 这一组。 */
  value: unknown
  /** 组里正常的行，保持进来的顺序。 */
  rows: TableRow[]
  /** 组尾淡的那一段。 */
  muted: TableRow[]
}

export type GroupOptions = {
  groupBy: string
  /** 哪个字段的哪些值算「淡的」。 */
  mutedField?: string
  mutedValues?: readonly unknown[]
}

const rank = (value: unknown): number | string | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value ? value : null

export function groupRows(
  rows: readonly TableRow[],
  { groupBy, mutedField, mutedValues = [] }: GroupOptions,
): RowGroup[] {
  const groups = new Map<unknown, RowGroup>()
  for (const row of rows) {
    const value = rank(row[groupBy])
    let group = groups.get(value)
    if (!group) {
      group = { value, rows: [], muted: [] }
      groups.set(value, group)
    }
    const muted = mutedField !== undefined && mutedValues.includes(row[mutedField])
    ;(muted ? group.muted : group.rows).push(row)
  }
  return [...groups.values()].sort((a, b) => {
    const x = rank(a.value)
    const y = rank(b.value)
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
    if (typeof x === 'number' && typeof y === 'number') return y - x
    return String(y).localeCompare(String(x))
  })
}

/** 组名：模板里的 {value} 换成分组的值；没给模板就是值本身。 */
export const groupTitle = (value: unknown, template?: string): string => {
  const text = plainText(value) || '—'
  return template ? template.replaceAll('{value}', text) : text
}
