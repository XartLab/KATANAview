// SPDX-License-Identifier: AGPL-3.0-only
import type { MatrixHeatColumn, MatrixHeatRow } from '@katana-ui/react/quant'
import type { TableRow } from './table-rows'

/** 立体的柱子行数多了互相挡住：最多画这么多行（表格那边照样有全部）。20 是估的，按 KatanaUI 演示页 12 行仍分得清往上放宽。 */
export const TERRAIN_ROWS = 20

export type TerrainMatrix = {
  columns: MatrixHeatColumn[]
  rows: MatrixHeatRow[]
  /** 表里一共几行：画不全时写出来。 */
  total: number
}

/** 表 → 行 × 列的计数。取不到的格子是空（null），不当 0；没有名字的行、整行都没有数的行不画。 */
export function terrainMatrix(
  rows: readonly TableRow[],
  nameField: string,
  valueFields: readonly { field: string; label: string }[],
  columns: readonly { key: string; label?: string }[] = [],
  limit = TERRAIN_ROWS,
): TerrainMatrix {
  const all = rows.flatMap((row): MatrixHeatRow[] => {
    const name = row[nameField]
    if (typeof name !== 'string' || name === '') return []
    const cells = valueFields.map(({ field }) => {
      const value = row[field]
      return { value: typeof value === 'number' && Number.isFinite(value) ? value : null }
    })
    return cells.some((cell) => cell.value !== null) ? [{ id: name, label: name, cells }] : []
  })
  return {
    columns: valueFields.map(({ field, label }) => ({
      id: field,
      label: columns.find((column) => column.key === field)?.label ?? label,
    })),
    rows: all.slice(0, Math.min(limit, TERRAIN_ROWS)),
    total: all.length,
  }
}
