// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { activateLocale } from '../../i18n/i18n'
import {
  cellText,
  conditionText,
  csvCell,
  csvHeader,
  filterRows,
  matches,
  parseConditions,
  sortRows,
} from './screener-model'

beforeAll(() => activateLocale('zh-CN'))

const row = (
  symbol: string,
  product: string,
  changePercent: number | null,
  fundingRate: number | null,
): DatasetRow => ({
  symbol,
  base: symbol.slice(0, 3),
  product,
  last: 100,
  changePercent,
  high: 110,
  low: 90,
  quoteVolume: 1_500_000,
  fundingRate,
})
const ROWS = [
  row('BTCUSDT@x', 'spot', 2, null),
  row('ETHUSDT.P@x', 'perp', 6.5, -0.012),
  row('SOLUSDT.P@x', 'perp', 5, 0.01),
  row('DOGUSDT@x', 'spot', null, null),
  row('XRPUSDT@x', 'spot', -7, null),
]
const symbols = (rows: readonly DatasetRow[]) => rows.map((item) => item.symbol)

describe('筛选（#705）', () => {
  it('大于是严格的：「24h 涨跌 > 5%」不含正好 5% 的，≥ 含', () => {
    expect(symbols(filterRows(ROWS, [{ field: 'changePercent', op: 'gt', value: 5 }]))).toEqual(['ETHUSDT.P@x'])
    expect(symbols(filterRows(ROWS, [{ field: 'changePercent', op: 'gte', value: 5 }]))).toEqual([
      'ETHUSDT.P@x',
      'SOLUSDT.P@x',
    ])
    expect(symbols(filterRows(ROWS, [{ field: 'changePercent', op: 'lte', value: -7 }]))).toEqual(['XRPUSDT@x'])
  })

  it('空的格不满足任何数字条件（现货没有资金费率，「资金费率 < 0」不会把它算进来）', () => {
    expect(symbols(filterRows(ROWS, [{ field: 'fundingRate', op: 'lt', value: 0 }]))).toEqual(['ETHUSDT.P@x'])
    expect(matches(ROWS[3], { field: 'changePercent', op: 'lt', value: 100 })).toBe(false)
  })

  it('条件之间是「且」；文字比较不分大小写；没有条件全留', () => {
    expect(
      symbols(
        filterRows(ROWS, [
          { field: 'product', op: 'eq', value: 'PERP' },
          { field: 'changePercent', op: 'gte', value: 5 },
          { field: 'fundingRate', op: 'gt', value: 0 },
        ]),
      ),
    ).toEqual(['SOLUSDT.P@x'])
    expect(symbols(filterRows(ROWS, [{ field: 'product', op: 'neq', value: 'perp' }]))).toEqual([
      'BTCUSDT@x',
      'DOGUSDT@x',
      'XRPUSDT@x',
    ])
    expect(filterRows(ROWS, [])).toHaveLength(ROWS.length)
  })

  it('条件写成标签上的字', () => {
    expect(conditionText({ field: 'changePercent', op: 'gt', value: 5 })).toBe('24h 涨跌 > 5%')
    expect(conditionText({ field: 'product', op: 'eq', value: 'perp' })).toBe('类型 = 永续')
  })

  it('设置里的条件读回来：坏的 JSON、形状不对的丢掉', () => {
    expect(parseConditions('not json')).toEqual([])
    expect(parseConditions(JSON.stringify([{ field: 'last', op: 'gt', value: 1 }, { field: 'last' }]))).toEqual([
      { field: 'last', op: 'gt', value: 1 },
    ])
  })
})

describe('排序（#705）', () => {
  it('数字按大小，正序倒序都把空的排在最后', () => {
    expect(symbols(sortRows(ROWS, 'changePercent:desc'))).toEqual([
      'ETHUSDT.P@x',
      'SOLUSDT.P@x',
      'BTCUSDT@x',
      'XRPUSDT@x',
      'DOGUSDT@x',
    ])
    expect(symbols(sortRows(ROWS, 'changePercent:asc'))).toEqual([
      'XRPUSDT@x',
      'BTCUSDT@x',
      'SOLUSDT.P@x',
      'ETHUSDT.P@x',
      'DOGUSDT@x',
    ])
    expect(symbols(sortRows(ROWS, 'fundingRate:asc')).slice(0, 2)).toEqual(['ETHUSDT.P@x', 'SOLUSDT.P@x'])
  })

  it('文字按字；值一样的保持原来的次序；认不出的排序不动', () => {
    expect(symbols(sortRows(ROWS, 'symbol:asc'))).toEqual([
      'BTCUSDT@x',
      'DOGUSDT@x',
      'ETHUSDT.P@x',
      'SOLUSDT.P@x',
      'XRPUSDT@x',
    ])
    expect(symbols(sortRows(ROWS, 'last:desc'))).toEqual(symbols(ROWS))
    expect(symbols(sortRows(ROWS, 'nope:desc'))).toEqual(symbols(ROWS))
    expect(symbols(sortRows(ROWS, ''))).toEqual(symbols(ROWS))
  })
})

describe('显示与导出（#705）', () => {
  it('格子：涨跌按百分数写、带正负号上色，资金费率四位，成交额缩写，类型写人话，空的写「—」', () => {
    expect(cellText('changePercent', 6.5)).toEqual({ text: '+6.50%', tone: 'up' })
    expect(cellText('fundingRate', -0.012)).toEqual({ text: '−0.0120%', tone: 'down' })
    expect(cellText('quoteVolume', 1_500_000).text).toBe('1.5M')
    expect(cellText('product', 'perp').text).toBe('永续')
    expect(cellText('fundingRate', null).text).toBe('—')
  })

  it('CSV：表头带单位，数原样不缩写，空的留空', () => {
    expect(csvHeader('changePercent')).toBe('24h 涨跌 (%)')
    expect(csvHeader('quoteVolume')).toBe('24h 成交额 (USDT)')
    expect(csvHeader('symbol')).toBe('品种')
    expect(csvCell('quoteVolume', ROWS[0])).toBe('1500000')
    expect(csvCell('fundingRate', ROWS[0])).toBe('')
  })
})
