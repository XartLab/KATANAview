// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { matchRows, missingOf, tableData, tableRows } from './table-rows'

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

describe('按一个值筛行', () => {
  it('没选不筛；选了只留相等的；行业被涨停池截到四个字的也算同一个，别的字段不放宽', () => {
    const pool = [{ industry: '汽车零部' }, { industry: '汽车服务' }, { industry: '白酒Ⅱ' }]
    expect(matchRows(pool, 'industry', '')).toHaveLength(3)
    expect(matchRows(pool, 'industry', '汽车零部件')).toEqual([{ industry: '汽车零部' }])
    expect(matchRows(pool, 'industry', '白酒Ⅱ')).toEqual([{ industry: '白酒Ⅱ' }])
    expect(matchRows([{ name: '汽车零部' }], 'name', '汽车零部件')).toEqual([])
  })
})

describe('表缺什么', () => {
  it('query 结果的 source.incomplete 原样给；没缺、取不到、不是 query 结果的是 null', () => {
    const table = (source: object) => ({ rows: [], fields: [], source })
    expect(missingOf(table({ incomplete: '还差 3 个板块的成分在取' }))).toBe('还差 3 个板块的成分在取')
    expect(missingOf(table({}))).toBeNull()
    expect(missingOf(undefined)).toBeNull()
    expect(missingOf([{ symbol: 'A' }])).toBeNull()
  })
})
