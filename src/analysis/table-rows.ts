// SPDX-License-Identifier: AGPL-3.0-only
// 分析组件里表格的行：从函数给的一列对象里挑、排、截。纯函数。

export type TableRow = Record<string, unknown>
export type TableOrder = { sortBy?: string; descending?: boolean; absolute?: boolean; limit?: number }

const isRow = (value: unknown): value is TableRow =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * sortBy 按哪一列排（数字比数字，别的比文字；没有值的排最后，不管升降）；absolute 按绝对值排（「最极端的几个」）；
 * limit 只留前几行。不是对象的行扔掉。
 */
export function tableRows(rows: unknown, { sortBy, descending, absolute, limit }: TableOrder = {}): TableRow[] {
  const list = Array.isArray(rows) ? rows.filter(isRow) : []
  if (sortBy) {
    const key = (row: TableRow): number | string | null => {
      const value = row[sortBy]
      if (typeof value === 'number' && Number.isFinite(value)) return absolute ? Math.abs(value) : value
      return typeof value === 'string' ? value : null
    }
    list.sort((a, b) => {
      const x = key(a)
      const y = key(b)
      if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1
      const order = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y))
      return descending ? -order : order
    })
  }
  return limit !== undefined && limit >= 0 ? list.slice(0, Math.floor(limit)) : list
}
