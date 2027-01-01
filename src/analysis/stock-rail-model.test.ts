// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { DatasetRow } from '@katanaview/market/wire/dataset'
import { describe, expect, it } from 'vite-plus/test'
import {
  barPoints,
  defaultStock,
  indexFor,
  industryPeers,
  intradayPoints,
  isStock,
  peersOf,
  reasonsOf,
  sealFacts,
  tradeFacts,
} from './stock-rail-model'
import { resolveTheme, type Source, type ThemeDay } from './theme-focus'

const ready = (rows: readonly DatasetRow[]): Source => ({ status: 'ready', rows, asOf: Date.parse('2026-12-25') })
const failed: Source = { status: 'failed', reason: '上游 502' }
const pools = [
  ready([
    { symbol: 'A', name: '甲', streak: 2, statDays: 3, statCount: 2, sealAmount: 5e7, firstSealedAt: 1, breaks: 1 },
  ]),
  ready([{ symbol: 'B', name: '乙', firstSealedAt: 2, breaks: 3, changePercent: 6 }]),
  ready([{ symbol: 'D', name: '丁', sealAmount: 1e7, opens: 0, streak: 1 }]),
  ready([{ symbol: 'C', name: '丙', prevStreak: 4, changePercent: -2 }]),
]
const day: ThemeDay = {
  day: '2026-12-25',
  today: ready([{ symbol: 'A', name: '甲', reasons: '摘帽+芯片', changePercent: 10 }]),
  previous: ready([
    { symbol: 'B', name: '乙', reasons: '芯片' },
    { symbol: 'C', name: '丙', reasons: '芯片+白酒' },
  ]),
  pools,
}

describe('那天封板怎么样', () => {
  it('封住、炸板、跌停、昨天涨停今天没封住、都不在，各写各的；没有的项是空，不补 0', () => {
    expect(sealFacts('A', pools)).toEqual({
      state: 'sealed',
      sealAmount: 5e7,
      firstSealedAt: 1,
      opens: 1,
      streak: 2,
      window: { days: 3, boards: 2 },
    })
    expect(sealFacts('B', pools)).toMatchObject({ state: 'broken', sealAmount: null, firstSealedAt: 2, opens: 3 })
    expect(sealFacts('D', pools)).toMatchObject({ state: 'limitDown', sealAmount: 1e7, opens: 0, firstSealedAt: null })
    expect(sealFacts('C', pools)).toMatchObject({ state: 'missed', streak: 4 })
    expect(sealFacts('Z', pools)).toMatchObject({ state: 'none' })
  })

  it('有一张池没取到时不说「没有涨停」', () => {
    expect(sealFacts('Z', [failed, ...pools.slice(1)])).toEqual({ pending: failed })
    expect(sealFacts('A', [pools[0], failed])).toMatchObject({ state: 'sealed' })
  })
})

describe('涨停原因与同题材', () => {
  it('当天没涨停的用前一个交易日的原因，并标出来', () => {
    expect(reasonsOf('A', day)).toEqual({ themes: ['摘帽', '芯片'], old: false })
    expect(reasonsOf('B', day)).toEqual({ themes: ['芯片'], old: true })
    expect(reasonsOf('Z', day)).toEqual({ themes: [], old: false })
  })

  it('没选题材：取自己的题材里票最多的；选中的题材里有它就用选中的，名单跟整屏亮着的一致', () => {
    const none = { status: 'none' } as const
    expect(peersOf('A', day, [failed], none)).toEqual({
      theme: '芯片',
      list: [
        { symbol: 'B', name: '乙', change: 6 },
        { symbol: 'C', name: '丙', change: -2 },
      ],
    })
    const focus = resolveTheme('白酒', day, { ...failed, absent: true }, failed)
    expect(peersOf('C', day, [failed], focus)).toEqual({ theme: '白酒', list: [] })
    expect(peersOf('A', day, [failed], focus)?.theme).toBe('芯片')
    expect(peersOf('Z', day, [failed], none)).toBeNull()
    // 选中的题材有腾讯成分：没涨停过的也在里面，名字与涨跌从成分表补。
    const listed = ready([{ symbol: 'X', name: '新', changePercent: 1 }])
    expect(peersOf('A', day, [listed, failed], resolveTheme('芯片', day, listed, failed))?.list).toEqual([
      { symbol: 'B', name: '乙', change: 6 },
      { symbol: 'X', name: '新', change: 1 },
      { symbol: 'C', name: '丙', change: -2 },
    ])
  })
})

describe('分时', () => {
  const at = (text: string) => Date.parse(`${text}+08:00`)
  it('不是看的那一天就是空，不拿别的日子顶', () => {
    const rows = [
      { symbol: 'A', time: at('2026-12-25T09:31:00'), clock: '09:31', changePercent: 1.5 },
      { symbol: 'X', time: at('2026-12-25T09:31:00'), clock: '09:31', changePercent: 9 },
    ]
    expect(intradayPoints(rows, 'A', '2026-12-25')).toEqual([{ time: '09:31', value: 1.5 }])
    expect(intradayPoints(rows, 'A', '2026-12-24')).toEqual([])
  })

  it('往日按前一个交易日的收盘算涨跌；没有昨收是空', () => {
    const bar = (text: string, close: number) => ({ time: at(text), close }) as Bar
    const minutes = [bar('2026-12-24T09:30:00', 11), bar('2026-12-25T09:30:00', 12)]
    const daily = [bar('2026-12-23T00:00:00', 10), bar('2026-12-24T00:00:00', 11)]
    const points = barPoints(minutes, daily, '2026-12-24')
    expect(points).toHaveLength(1)
    expect(points[0].time).toBe('09:31')
    expect(points[0].value).toBeCloseTo(10)
    expect(barPoints(minutes, [], '2026-12-24')).toEqual([])
  })
})

it('叠哪个指数、哪些代码是股票', () => {
  expect(['300750.XSHE', '688981.XSHG', '000001.XSHE', '600519.XSHG'].map(indexFor)).toEqual([
    '399006.XSHE',
    '000688.XSHG',
    '399001.XSHE',
    '000001.XSHG',
  ])
  expect(['600519.XSHG', '000001.XSHE', '301234.XSHE', '920001.BJSE'].every(isStock)).toBe(true)
  expect(['000001.XSHG', '399006.XSHE', '510300.XSHG', '000688.XSHG'].some(isStock)).toBe(false)
})

describe('一直在右边的股票栏', () => {
  const limitUp = ready([
    { symbol: 'A', name: '甲', streak: 1, firstSealedAt: 1, industry: '银行', amount: 3, turnoverRate: 2.5 },
    { symbol: 'B', name: '乙', streak: 4, firstSealedAt: 9, industry: '汽车', changePercent: 10 },
    { symbol: 'C', name: '丙', streak: 4, firstSealedAt: 5, industry: '汽车', changePercent: 20 },
  ])

  it('没点过股票时放连板最高、封得最早的；选了题材就在它里面挑，里面没有涨停的照旧', () => {
    const none = resolveTheme('', day, failed, failed)
    expect(defaultStock(limitUp, none)).toMatchObject({ symbol: 'C', theme: '' })
    const members = (...symbols: string[]) =>
      ({ status: 'ready', name: '芯片', basis: 'today', members: new Set(symbols) }) as const
    expect(defaultStock(limitUp, members('A'))).toMatchObject({ symbol: 'A', ties: 1, theme: '芯片' })
    expect(defaultStock(limitUp, members('X'))).toMatchObject({ symbol: 'C', theme: '' })
    expect(defaultStock(failed, none)).toBeNull()
  })

  it('成交、换手、行业从它在的那张表里取；同行业的票去掉自己和重复的，涨得多的在前', () => {
    const previous = ready([
      { symbol: 'D', name: '丁', industry: '汽车', changePercent: 15 },
      { symbol: 'B', name: '乙', industry: '汽车', changePercent: 1 },
    ])
    expect(tradeFacts('A', [limitUp])).toEqual({ industry: '银行', amount: 3, turnover: 2.5, float: null })
    expect(tradeFacts('Z', [limitUp, failed])).toBeNull()
    expect(industryPeers('C', [limitUp, previous])).toMatchObject({
      theme: '汽车',
      list: [
        { symbol: 'D', change: 15 },
        { symbol: 'B', change: 10 },
      ],
    })
    expect(industryPeers('A', [limitUp, previous])).toBeNull()
  })
})
