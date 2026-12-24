// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { TERRAIN_ROWS, terrainMatrix } from './terrain-model'

const FIELDS = [
  { field: 'day4', label: 'Limit-ups, day -1' },
  { field: 'day5', label: 'Limit-ups, day 0' },
]

describe('地形的行列（#3133）', () => {
  it('取不到的格子是空，不当 0；整行没有数、没有名字的不画；列头用表格写的名字', () => {
    const matrix = terrainMatrix(
      [
        { theme: '机器人', day4: 3, day5: 0 },
        { theme: '算力', day4: null, day5: 5 },
        { theme: '没数的', day4: null },
        { theme: '', day4: 1, day5: 1 },
      ],
      'theme',
      FIELDS,
      [{ key: 'day5', label: '当日' }],
    )
    expect(matrix.columns.map((column) => column.label)).toEqual(['Limit-ups, day -1', '当日'])
    expect(matrix.rows.map((row) => [row.id, ...row.cells.map((cell) => cell!.value)])).toEqual([
      ['机器人', 3, 0],
      ['算力', null, 5],
    ])
    expect(matrix.total).toBe(2)
  })

  it('最多画 TERRAIN_ROWS 行，原来的截几行更小就照它；total 写全部', () => {
    const rows = Array.from({ length: 50 }, (_, i) => ({ theme: `题材 ${i}`, day4: 1, day5: 1 }))
    expect(terrainMatrix(rows, 'theme', FIELDS, [], 40)).toMatchObject({ total: 50, rows: { length: TERRAIN_ROWS } })
    expect(terrainMatrix(rows, 'theme', FIELDS, [], 6).rows).toHaveLength(6)
  })
})
