// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetField, DatasetRow } from '@katanaview/market/wire/dataset'
import { matchFilter, pageTable, type PageDefinition } from './user-page-rows'
import { checkPageFields, checkPageShape } from './user-page'
import vectors from './user-page-rows.vectors.json'

const fields = vectors.fields as DatasetField[]

describe('自建分析页的表格变换（金样例）', () => {
  for (const item of vectors.cases) {
    it(item.name, () => {
      // 金样例的定义本身要合规：形状与字段都过得了校验（期望输出只给合规的定义）。
      const shape = checkPageShape(item.definition)
      expect(shape.ok).toBe(true)
      const definition = item.definition as PageDefinition
      expect(checkPageFields(definition, fields)).toEqual([])
      const rows = ('rows' in item ? item.rows : vectors.rows) as DatasetRow[]
      expect(pageTable(definition, fields, rows)).toEqual(item.expected)
    })
  }

  it('不改输入的行', () => {
    const rows = structuredClone(vectors.rows) as DatasetRow[]
    pageTable(vectors.cases[0]!.definition as PageDefinition, fields, rows)
    expect(rows).toEqual(vectors.rows)
  })

  it('没勾成列的品种代码与名称照样留在行里（联动用），但不多出列', () => {
    const base = { name: '页', dataset: 'cn.snapshot', filters: [], columns: ['last'] }
    for (const definition of [
      { ...base, template: 'table' },
      { ...base, template: 'ranking', rankBy: 'last' },
    ] as PageDefinition[]) {
      const table = pageTable(definition, fields, [{ symbol: 'A', name: '甲', last: 1 }], ['symbol', 'name'])
      expect(table.rows[0]).toMatchObject({ symbol: 'A', name: '甲', last: 1 })
      expect(table.columns.map((column) => column.key)).not.toContain('symbol')
    }
  })

  it('缺值只认「缺值」：大小比较、等于、包含都不收它，不当 0', () => {
    const row: DatasetRow = { last: null, name: null }
    for (const op of ['gt', 'gte', 'lt', 'lte', 'eq', 'ne'] as const)
      expect(matchFilter(row, { field: 'last', op, value: 0 })).toBe(false)
    expect(matchFilter(row, { field: 'name', op: 'contains', value: '' })).toBe(false)
    expect(matchFilter(row, { field: 'last', op: 'missing' })).toBe(true)
    expect(matchFilter(row, { field: 'last', op: 'present' })).toBe(false)
  })
})
