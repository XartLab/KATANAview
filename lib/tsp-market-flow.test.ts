import { describe, expect, it } from 'vitest'
import type { MarketUniverse } from './market-data'
import {
  fromTspSymbol,
  isAShareInstrumentCode,
  isStandardInstrumentCode,
  isTspConceptResult,
  marketUniverseIncludesAShares,
  parseTspConceptRecords,
  pickTspCollection,
  toTspSymbol,
  TSP_CONCEPTS_SOURCE,
} from './tsp-market-flow'

// 既有导出行形状：concepts 是字符串数组，W1 折叠路径后这套语义必须原样保留。
const exportRows = [
  { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费', '白酒'] },
  { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
]
// TSP 侧概念成分来自 ext-data 快照数据集：TSP 补规范化列 symbol/name，概念在数据集自带列里。
const conceptRows = [
  { 股票代码: '600519.SH', 股票简称: '贵州茅台', 所属概念: '白酒;消费;白酒', symbol: '600519.SH', code: '600519', name: '贵州茅台' },
  { 股票代码: '000001.SZ', 股票简称: '平安银行', 所属概念: '银行', symbol: '000001.SZ', code: '000001', name: '平安银行' },
]
const normalizedRecords = [
  { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] },
  { symbol: '000001.SZ', name: '平安银行', concepts: ['银行'] },
]

describe('TSP ths-concepts contract', () => {
  it('keeps valid records and normalizes duplicate concept labels', () => {
    expect(parseTspConceptRecords(exportRows)).toEqual({ records: normalizedRecords, dropped: 0 })
  })

  it('normalizes TSP Shanghai symbols to the project market suffix', () => {
    expect(parseTspConceptRecords([{ symbol: '600519.SH', name: '贵州茅台', concepts: ['白酒'] }])).toEqual({
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
      dropped: 0,
    })
  })

  it('drops malformed records while retaining valid records', () => {
    const result = parseTspConceptRecords([
      ...exportRows,
      { symbol: '600000', name: '缺少交易所', concepts: ['银行'] },
      { symbol: '601318.SS', name: '空概念', concepts: [] },
      { symbol: 'not-a-symbol', name: '非法代码', concepts: ['测试'] },
      { symbol: '601398.SS', name: '混合概念类型', concepts: ['银行', 42] },
    ])
    expect(result.records).toHaveLength(2)
    expect(result.dropped).toBe(4)
  })

  it('applies the same normalization to TSP ext-data dataset rows', () => {
    expect(parseTspConceptRecords(conceptRows)).toEqual({ records: normalizedRecords, dropped: 0 })
  })

  it('drops malformed ext-data rows while retaining valid rows', () => {
    const result = parseTspConceptRecords([
      ...conceptRows,
      { symbol: '600000', name: '缺少交易场所后缀', 所属概念: '银行' },
      { symbol: '601318.SS', name: '空概念', 所属概念: ' ; ' },
      { symbol: '601398.SS', 所属概念: '银行' },
      { symbol: '601988.SS', name: '缺概念列' },
    ])
    expect(result.records).toHaveLength(2)
    expect(result.dropped).toBe(4)
  })

  it('reads the concept column the dataset declares', () => {
    const rows = [{ symbol: '600519.SH', name: '贵州茅台', concept_names: '白酒;消费' }]
    expect(parseTspConceptRecords(rows, 'concept_names').records).toEqual([
      { symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒', '消费'] },
    ])
    expect(parseTspConceptRecords(rows).dropped).toBe(1)
  })

  it('treats a non-array upstream payload as one dropped record instead of silent success', () => {
    expect(parseTspConceptRecords({ rows: conceptRows })).toEqual({ records: [], dropped: 1 })
  })

  it('accepts the bare array, the named collection, and rejects other shapes', () => {
    expect(pickTspCollection(conceptRows)).toBe(conceptRows)
    expect(pickTspCollection({ rows: conceptRows })).toBe(conceptRows)
    expect(pickTspCollection({ presets: conceptRows }, 'presets')).toBe(conceptRows)
    expect(pickTspCollection({ rows: conceptRows }, 'presets')).toBeNull()
    expect(pickTspCollection({ ok: true })).toBeNull()
    expect(pickTspCollection('600519.SS')).toBeNull()
  })

  it('accepts normalized envelope records and rejects raw or malformed shapes', () => {
    const envelope = {
      records: [{ symbol: '600519.SS', name: '贵州茅台', concepts: ['白酒'] }],
      fetchedAt: 1000,
      source: TSP_CONCEPTS_SOURCE,
      status: 'ok',
      dropped: 0,
    }
    expect(isTspConceptResult(envelope)).toBe(true)
    expect(isTspConceptResult({ ...envelope, status: 'stale' })).toBe(false)
    expect(isTspConceptResult({ ...envelope, dropped: -1 })).toBe(false)
    expect(isTspConceptResult({ ...envelope, records: [{ symbol: '600519.SS', name: '缺概念' }] })).toBe(false)
    // 非 A 股记录是合法信封内容，由面板的 A 股门控显式排除，不折叠成错误态。
    expect(isTspConceptResult({ ...envelope, records: [{ symbol: '00700.HK', name: '腾讯控股', concepts: ['互联网'] }] })).toBe(
      true,
    )
    // 未规范化的 ext-data 原始行不是信封记录。
    expect(isTspConceptResult({ ...envelope, records: conceptRows })).toBe(false)
    expect(isTspConceptResult(conceptRows)).toBe(false)
  })
})

describe('A-share market gate', () => {
  const cases: Array<{ value: unknown; aShare: boolean; standard: boolean; note: string }> = [
    { value: '600519.SS', aShare: true, standard: true, note: '沪市（项目内后缀）' },
    { value: '600519.SH', aShare: true, standard: true, note: '沪市（TSP 侧后缀）' },
    { value: '000001.SZ', aShare: true, standard: true, note: '深市' },
    { value: '430047.BJ', aShare: true, standard: true, note: '北交所' },
    { value: ' 600519.ss ', aShare: true, standard: false, note: '空白与小写规范化' },
    { value: '00700.HK', aShare: false, standard: true, note: '港股' },
    { value: 'AAPL', aShare: false, standard: true, note: '美股' },
    { value: 'BRK.B', aShare: false, standard: true, note: '美股带后缀' },
    { value: '600519', aShare: false, standard: false, note: '无交易场所后缀' },
    { value: '60051.SS', aShare: false, standard: false, note: '位数不足' },
    { value: '600519.SG', aShare: false, standard: false, note: '未知交易场所' },
    { value: '', aShare: false, standard: false, note: '空字符串' },
    { value: 600519, aShare: false, standard: false, note: '非字符串' },
    { value: null, aShare: false, standard: false, note: 'null' },
  ]

  for (const { value, aShare, standard, note } of cases) {
    it(`${note}：A 股判定 ${String(aShare)}，跨市场判定 ${String(standard)}`, () => {
      expect(isAShareInstrumentCode(value)).toBe(aShare)
      expect(isStandardInstrumentCode(value)).toBe(standard)
    })
  }

  it('maps project symbols to TSP symbols only inside the A-share universe', () => {
    expect(toTspSymbol('600519.SS')).toBe('600519.SH')
    expect(toTspSymbol(' 000001.sz ')).toBe('000001.SZ')
    expect(toTspSymbol('430047.BJ')).toBe('430047.BJ')
    expect(toTspSymbol('00700.HK')).toBeNull()
    expect(toTspSymbol('AAPL')).toBeNull()
    expect(toTspSymbol('600519')).toBeNull()
  })

  it('maps TSP symbols back to project symbols and rejects other markets', () => {
    expect(fromTspSymbol('600519.SH')).toBe('600519.SS')
    expect(fromTspSymbol('000001.SZ')).toBe('000001.SZ')
    expect(fromTspSymbol('00700.HK')).toBeNull()
    expect(fromTspSymbol(42)).toBeNull()
  })
})

describe('市场级门控：工作区市场范围是否含 A 股', () => {
  const cases: Array<{ universe: MarketUniverse | undefined; includes: boolean; note: string }> = [
    { universe: 'all', includes: true, note: '全市场' },
    { universe: 'cn', includes: true, note: 'A 股' },
    { universe: undefined, includes: true, note: '旧存档无 universe 字段，按全市场处理' },
    { universe: 'crypto', includes: false, note: '加密' },
    { universe: 'us_futures', includes: false, note: '美股期货' },
    { universe: 'global', includes: false, note: '全球指数' },
    { universe: 'etf', includes: false, note: 'ETF' },
    { universe: 'forex', includes: false, note: '外汇' },
    { universe: 'commodity', includes: false, note: '商品' },
    { universe: 'hk' as MarketUniverse, includes: false, note: '未知范围一律不命中' },
  ]

  for (const { universe, includes, note } of cases) {
    it(`${note}：市场级读适用 ${String(includes)}`, () => {
      expect(marketUniverseIncludesAShares(universe)).toBe(includes)
    })
  }

  it('与单个交易品种的 A 股门控互不影响', () => {
    // 工作区范围是全球，但个股代码仍可能是 A 股：两个门控管的是不同的问题。
    expect(marketUniverseIncludesAShares('global')).toBe(false)
    expect(isAShareInstrumentCode('600519.SS')).toBe(true)
    expect(marketUniverseIncludesAShares('cn')).toBe(true)
    expect(isAShareInstrumentCode('00700.HK')).toBe(false)
  })
})
