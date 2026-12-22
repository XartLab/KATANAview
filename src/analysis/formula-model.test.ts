// SPDX-License-Identifier: AGPL-3.0-only
// 「选股公式」的界面模型（#2733）：卡片按策略池出、增减与走势照表；合并表只算池里的公式、点卡片筛单条、多条命中在上、盯着的新命中标出；
// 本机阈值只写跟默认不一样的，越界夹回。
import { CN_FORMULA_IDS } from '@katanaview/market/cn-formulas'
import { describe, expect, it } from 'vite-plus/test'
import {
  formulaCards,
  formulaList,
  formulaRows,
  formulaSettings,
  lastHitDay,
  pairRanges,
  movingAverage,
  paramsOf,
  parseBars,
  sortFormulaRows,
  withFormulaParams,
} from './formula-model'

const counts = CN_FORMULA_IDS.map((formula, at) => ({
  formula,
  group: 'trend',
  hits: at === 1 ? null : at,
  prevHits: 2,
  judged: 100,
  history: at === 1 ? '1,,3' : '1,2,3',
  historyDates: '2026-09-28,2026-09-29,2026-09-30',
}))
const hits = [
  {
    symbol: '600001.XSHG',
    name: 'A',
    hits: 'macd-golden',
    newHits: 'macd-golden',
    detail: '{}',
    endDate: '2026-09-30',
  },
  {
    symbol: '600002.XSHG',
    name: 'B',
    hits: 'macd-golden,turtle-20,limit-gene',
    newHits: 'turtle-20',
    changePercent: 0.0312,
    detail: JSON.stringify({ 'turtle-20': [['high', 10.5, '>', 10.2, true]] }),
    endDate: '2026-09-30',
  },
  { symbol: '000003.XSHE', name: 'C', hits: 'limit-gene', newHits: '', detail: 'bad json', endDate: '2026-09-30' },
]

describe('选股公式的界面模型', () => {
  it('卡片：只出池里的、按公式库次序；增减 = 今天 − 前一天，今天没数是 null；走势里空的日子是 null', () => {
    const cards = formulaCards(counts, { hidden: ['ma20-slope'], watch: ['turtle-20'], settings: { 'kdj-golden': {} } })
    expect(cards.map((card) => card.id)).toEqual(CN_FORMULA_IDS.slice(1))
    expect(cards[0]).toMatchObject({ id: 'macd-golden', hits: null, delta: null, history: [1, null, 3] })
    expect(cards[1]).toMatchObject({ id: 'kdj-golden', hits: 2, delta: 0, tuned: true })
    expect(cards.find((card) => card.id === 'turtle-20')!.watched).toBe(true)
  })

  it('合并表：多条命中在上；池里拿掉的公式不算、只命中它的票不出；点卡片筛单条', () => {
    const rows = formulaRows(hits, { hidden: [], watch: ['turtle-20'], focus: null })
    expect(rows.map((row) => [row.symbol, row.hits.length])).toEqual([
      ['600002.XSHG', 3],
      ['000003.XSHE', 1],
      ['600001.XSHG', 1],
    ])
    expect(rows[0]).toMatchObject({ fresh: ['turtle-20'], watchedFresh: ['turtle-20'], change: 0.0312 })
    expect(rows[0].detail['turtle-20']).toEqual([{ id: 'high', left: 10.5, op: '>', right: 10.2, pass: true }])
    // 写坏的条件读数当没给，不抛。
    expect(rows[1].detail).toEqual({})
    const pooled = formulaRows(hits, { hidden: ['limit-gene'], watch: [], focus: null })
    expect(pooled.map((row) => row.symbol)).toEqual(['600002.XSHG', '600001.XSHG'])
    expect(pooled[0].hits).toEqual(['macd-golden', 'turtle-20'])
    const focused = formulaRows(hits, { hidden: [], watch: [], focus: 'turtle-20' })
    expect(focused.map((row) => row.symbol)).toEqual(['600002.XSHG'])
  })

  it('盯着的新命中：同条数的排在前面', () => {
    const rows = formulaRows(hits, { hidden: [], watch: ['macd-golden'], focus: null })
    expect(rows.map((row) => row.symbol)).toEqual(['600002.XSHG', '600001.XSHG', '000003.XSHE'])
  })

  it('本机阈值：跟默认一样的不写，整条默认就去掉；越界夹回；认不出的公式与不是数的丢掉', () => {
    expect(withFormulaParams({}, 'macd-golden', { volumeRatioMin: 1.5 })).toBe('')
    const text = withFormulaParams({}, 'macd-golden', { volumeRatioMin: 99 })
    expect(JSON.parse(text)).toEqual({ 'macd-golden': { volumeRatioMin: 5 } })
    expect(withFormulaParams(formulaSettings(text), 'macd-golden', { volumeRatioMin: 1.5 })).toBe('')
    expect(formulaSettings('{"nope":{"a":1},"macd-golden":{"volumeRatioMin":"x","other":2}}')).toEqual({
      'macd-golden': { other: 2 },
    })
    expect(formulaSettings('{bad')).toEqual({})
    expect(paramsOf({ 'macd-golden': { volumeRatioMin: 2 } }, 'macd-golden')).toEqual({ volumeRatioMin: 2 })
    expect(paramsOf({}, 'turtle-20')).toEqual({})
  })

  it('公式编号的清单：去重、按公式库次序、认不出的丢掉', () => {
    expect(formulaList('turtle-20, macd-golden,turtle-20,nope')).toEqual(['macd-golden', 'turtle-20'])
    expect(formulaList(undefined)).toEqual([])
  })

  it('日 K：「开,高,低,收,量」解析，坏的那根丢掉；均线前 n − 1 根是 null；排序没有数的排最后', () => {
    expect(parseBars('10,11,9,10.5,100;0,1,1,1,1;10.5,12,10,11.8,250')).toEqual([
      { open: 10, high: 11, low: 9, close: 10.5, volume: 100 },
      { open: 10.5, high: 12, low: 10, close: 11.8, volume: 250 },
    ])
    expect(parseBars(undefined)).toEqual([])
    expect(movingAverage([1, 2, 3, 4], 3)).toEqual([null, null, 2, 3])
    const rows = formulaRows(
      [
        { symbol: 'A', hits: 'macd-golden', volumeRatio: 1.2 },
        { symbol: 'B', hits: 'macd-golden', volumeRatio: null },
        { symbol: 'C', hits: 'macd-golden', volumeRatio: 3 },
      ],
      { hidden: [], watch: [], focus: null },
    )
    expect(sortFormulaRows(rows, 'volumeRatio').map((row) => row.symbol)).toEqual(['C', 'A', 'B'])
    expect(sortFormulaRows(rows, 'hits').map((row) => row.symbol)).toEqual(['A', 'B', 'C'])
  })

  it('空结果的出路：那天之前最近一次有命中的交易日与只数；0 与没数的日子跳过，20 天都没有是 null', () => {
    const card = formulaCards(counts, { hidden: [], watch: [], settings: {} })[0]
    const make = (history: (number | null)[]) => ({
      ...card,
      history,
      dates: ['2026-09-28', '2026-09-29', '2026-09-30'],
    })
    expect(lastHitDay(make([3, 0, 0]), '2026-09-30')).toEqual({ date: '2026-09-28', hits: 3 })
    expect(lastHitDay(make([3, null, 5]), '2026-09-30')).toEqual({ date: '2026-09-28', hits: 3 })
    // 只看 before 之前：那天自己有命中不算（回放到那天时结果本来就不空）。
    expect(lastHitDay(make([0, 2, 5]), '2026-09-29')).toBeNull()
    expect(lastHitDay(make([0, 0, 0]), '2026-09-30')).toBeNull()
  })

  it('同一个量的下限与上限合成一行区间，放在先出现的那条的位置；两个读数相比的（key 是 null）不合', () => {
    const items = [
      { id: 'limit', key: null, op: '>=' as const },
      { id: 'brokenCap', key: '断板天数', op: '<=' as const },
      { id: 'volume', key: '量比', op: '>=' as const },
      { id: 'broken', key: '断板天数', op: '>=' as const },
      { id: 'other', key: null, op: '<=' as const },
    ]
    const out = pairRanges(
      items,
      (item) => item.key,
      (item) => item.op,
    )
    expect(out.map((item) => (item.kind === 'one' ? item.item.id : `${item.lower.id}..${item.upper.id}`))).toEqual([
      'limit',
      'broken..brokenCap',
      'volume',
      'other',
    ])
    // 两条都是下限：不合。
    const same = pairRanges(
      [items[2], { id: 'v2', key: '量比', op: '>' as const }],
      (item) => item.key,
      (item) => item.op,
    )
    expect(same.map((item) => item.kind)).toEqual(['one', 'one'])
  })
})
