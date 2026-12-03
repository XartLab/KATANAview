// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { tableData, tableRows } from './table-rows'

const rows = [
  { symbol: 'A', change: 0.02 },
  { symbol: 'B', change: -0.08 },
  { symbol: 'C', change: null },
  { symbol: 'D', change: 0.05 },
  'not a row',
]

describe('表格的行', () => {
  it('不是对象的行扔掉，不排时保持原样', () => {
    expect(tableRows(rows).map((row) => row.symbol)).toEqual(['A', 'B', 'C', 'D'])
    expect(tableRows(undefined)).toEqual([])
  })

  it('按数字排，没有值的排最后（升降都是）', () => {
    expect(tableRows(rows, { sortBy: 'change' }).map((row) => row.symbol)).toEqual(['B', 'A', 'D', 'C'])
    expect(tableRows(rows, { sortBy: 'change', descending: true }).map((row) => row.symbol)).toEqual([
      'D',
      'A',
      'B',
      'C',
    ])
  })

  it('按绝对值排、只留前几行：「最极端的几个」', () => {
    expect(
      tableRows(rows, { sortBy: 'change', descending: true, absolute: true, limit: 2 }).map((row) => row.symbol),
    ).toEqual(['B', 'D'])
  })

  it('文字按字典序', () => {
    expect(tableRows([{ s: 'b' }, { s: 'a' }], { sortBy: 's' }).map((row) => row.s)).toEqual(['a', 'b'])
  })
})

describe('表的钟点属于哪个时区', () => {
  const table = (dataset: string) => ({ dataset, fields: [], rows: [{ symbol: 'A' }] })

  it('A 股的数据集（cn.*）带交易所的时区 Asia/Shanghai，别的数据集和没有数据集名的行没有', () => {
    expect(tableData(table('cn.limitUp')).exchangeZone).toBe('Asia/Shanghai')
    expect(tableData(table('cn.overseas')).exchangeZone).toBe('Asia/Shanghai')
    expect(tableData(table('crypto.tickers')).exchangeZone).toBeNull()
    expect(tableData(table('sim.movers')).exchangeZone).toBeNull()
    expect(tableData({ fields: [], rows: [] }).exchangeZone).toBeNull()
    expect(tableData([{ a: 1 }]).exchangeZone).toBeNull()
  })
})
