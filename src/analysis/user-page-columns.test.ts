// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DatasetField } from '@katanaview/market/wire/dataset'
import { i18n } from '../i18n/i18n'
import { fitDigits, pageColumns } from './user-page-columns'
import { pageTable, type PageDefinition } from './user-page-rows'
import vectors from './user-page-rows.vectors.json'

const fields = vectors.fields as DatasetField[]

describe('自建分析页的列声明', () => {
  it('排名榜：名次是整数；涨跌幅按百分比带正负号（按涨跌配色上色）；金额按大小写（A 股表写成万 / 亿）；字段名写中文', () => {
    const definition: PageDefinition = {
      name: 'x',
      template: 'ranking',
      dataset: 'cn.snapshot',
      rankBy: 'changePercent',
      columns: ['symbol', 'name', 'board', 'amount'],
      filters: [],
    }
    const { columns } = pageTable(definition, fields, [])
    expect(pageColumns(i18n, columns, fields)).toEqual([
      { key: '$rank', label: '名次', format: 'number', digits: 0, pin: true },
      { key: 'symbol', label: '代码', format: 'text' },
      { key: 'name', label: '名称', format: 'text' },
      {
        key: 'board',
        label: '板块',
        format: 'text',
        map: { main: '主板', chinext: '创业板', star: '科创板', bse: '北交所', etf: 'ETF' },
      },
      { key: 'amount', label: '成交额', format: 'auto', digits: 2 },
      { key: 'changePercent', label: '涨跌幅', format: 'percent', signed: true },
    ])
  })

  it('热度榜：组名、行数、指标名带算法', () => {
    const definition: PageDefinition = {
      name: 'x',
      template: 'dimension',
      dataset: 'cn.snapshot',
      dimension: 'board',
      metrics: [
        { field: 'changePercent', op: 'avg' },
        { field: 'amount', op: 'max' },
      ],
      columns: [],
      filters: [],
    }
    const labels = pageColumns(i18n, pageTable(definition, fields, []).columns, fields).map((column) => column.label)
    expect(labels).toEqual(['板块', '行数', '平均涨跌幅', '最大成交额'])
  })

  it('不是货币与百分比的单位写在列名后面，写成字', () => {
    const volume: DatasetField = { name: 'volume', label: 'Volume', type: 'number', unit: 'shares', role: 'value' }
    const columns = pageColumns(i18n, [{ key: 'volume', kind: 'field', field: 'volume' }], [volume])
    expect(columns[0]?.label).toBe('成交量（股）')
  })

  it('布尔字段写是 / 否', () => {
    const st: DatasetField = { name: 'st', label: 'ST', type: 'boolean', role: 'category' }
    expect(pageColumns(i18n, [{ key: 'st', kind: 'field', field: 'st' }], [st])[0]?.map).toEqual({
      true: '是',
      false: '否',
    })
  })

  it('没定小数位的数列按实际的数统一位数，最多 4 位；定了的、一百万以上的不动', () => {
    const columns = fitDigits(
      [
        { key: 'rps', label: 'RPS', format: 'auto' },
        { key: 'price', label: '价', format: 'auto', digits: 2 },
        { key: 'big', label: '额', format: 'auto' },
      ],
      [
        { rps: 95, price: 7.1, big: 12_345_678.9 },
        { rps: 99.5, price: 12.86, big: null },
        { rps: 1 / 3, price: null, big: 3 },
      ],
    )
    expect(columns.map((column) => column.digits)).toEqual([4, 2, 0])
  })
})
