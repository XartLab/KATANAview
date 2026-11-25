// SPDX-License-Identifier: AGPL-3.0-only
import { i18n } from '../../i18n/i18n'
import type { Instrument, Quote24h } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import {
  datasetOf,
  encodeHot,
  hotListsOf,
  parseHot,
  rankHot,
  rowsFromDirectory,
  rowsFromLimitUp,
  rowsFromSnapshot,
  type HotListId,
  type HotMetric,
  type HotRow,
} from './hot-lists'

const row = (ref: string, patch: Partial<HotRow> = {}): HotRow => ({
  ref,
  code: ref.slice(0, ref.lastIndexOf('.')),
  name: ref,
  venue: ref.slice(ref.lastIndexOf('.') + 1),
  last: null,
  changePercent: null,
  amount: null,
  volume: null,
  turnoverRate: null,
  open: null,
  prevClose: null,
  streak: null,
  firstSealedAt: null,
  ...patch,
})
/** 最后一列，标签翻成当前语言。 */
const shown = (metric: HotMetric | null) => metric && { ...metric, label: i18n._(metric.label) }
const refs = (list: HotListId, rows: HotRow[], venues: string[] = []) =>
  rankHot(list, rows, { venues }).rows.map((item) => item.row.ref)

// 快照式的行：只有最新价、涨跌幅、成交额、成交量、换手率。
const SNAPSHOT: HotRow[] = [
  row('600519.XSHG', { last: 1500, changePercent: 1.5, amount: 3e9, volume: 2e6, turnoverRate: 0.4 }),
  row('000001.XSHE', { last: 11, changePercent: 7.2, amount: 1e9, volume: 9e7, turnoverRate: 2.1 }),
  row('300750.XSHE', { last: 250, changePercent: -3.4, amount: 5e9, volume: 2e7, turnoverRate: 5.5 }),
  row('920992.BJSE', { last: 20, changePercent: 20.1, amount: 2e8, volume: 1e7, turnoverRate: 12 }),
  row('688981.XSHG', { last: 80, changePercent: 0, amount: 7e8, volume: 8e6, turnoverRate: 0 }),
  row('000004.XSHE', { last: 8, changePercent: -9.9, amount: 1e8, volume: 3e6, turnoverRate: 0.7 }),
]

describe('热门榜：涨跌与成交', () => {
  it('涨幅榜：只有涨的，大的在前；平盘和跌的不上榜', () => {
    expect(refs('gain', SNAPSHOT)).toEqual(['920992.BJSE', '000001.XSHE', '600519.XSHG'])
  })

  it('跌幅榜：只有跌的，跌得多的在前', () => {
    expect(refs('lose', SNAPSHOT)).toEqual(['000004.XSHE', '300750.XSHE'])
  })

  it('成交量排行：有成交量按成交量排；整张表都没有（加密只给成交额）就按成交额，并写明', () => {
    expect(refs('volume', SNAPSHOT)).toEqual([
      '000001.XSHE',
      '300750.XSHE',
      '920992.BJSE',
      '688981.XSHG',
      '000004.XSHE',
      '600519.XSHG',
    ])
    const crypto = [row('A@x', { amount: 5 }), row('B@x', { amount: 9 })]
    const ranked = rankHot('volume', crypto)
    expect(ranked.rows.map((item) => item.row.ref)).toEqual(['B@x', 'A@x'])
    expect(shown(ranked.rows[0].metric)).toEqual({ label: '成交额', kind: 'amount', value: 9 })
    expect(shown(rankHot('volume', SNAPSHOT).rows[0].metric)?.label).toBe('成交量')
  })

  it('换手榜：换手率大的在前，0 不上榜', () => {
    expect(refs('turnover', SNAPSHOT)).toEqual([
      '920992.BJSE',
      '300750.XSHE',
      '000001.XSHE',
      '000004.XSHE',
      '600519.XSHG',
    ])
  })

  it('交易所药丸：只留选中的交易所；一个都没选是全部', () => {
    expect(refs('gain', SNAPSHOT, ['XSHE'])).toEqual(['000001.XSHE'])
    expect(refs('gain', SNAPSHOT, ['XSHG', 'BJSE'])).toEqual(['920992.BJSE', '600519.XSHG'])
    expect(refs('gain', SNAPSHOT, [])).toHaveLength(3)
  })

  it('值一样的保持进来的顺序；最多列 limit 行', () => {
    const rows = [row('B@x', { changePercent: 2 }), row('A@x', { changePercent: 2 }), row('C@x', { changePercent: 3 })]
    expect(refs('gain', rows)).toEqual(['C@x', 'B@x', 'A@x'])
    expect(rankHot('gain', rows, { limit: 2 }).rows).toHaveLength(2)
  })

  it('这一行缺榜单要的值就不上榜，不当 0', () => {
    const rows = [
      row('A@x', { changePercent: 1 }),
      row('B@x', { changePercent: null }),
      row('C@x', { changePercent: -1 }),
    ]
    expect(refs('gain', rows)).toEqual(['A@x'])
    expect(refs('lose', rows)).toEqual(['C@x'])
  })
})

describe('热门榜：日内与跳空', () => {
  const rows = [
    row('A@x', { open: 100, last: 105, prevClose: 98 }), // 日内 +5%，跳空 +2.04%
    row('B@x', { open: 100, last: 90, prevClose: 110 }), // 日内 -10%，跳空 -9.09%
    row('C@x', { open: 50, last: 51, prevClose: 49 }), // 日内 +2%，跳空 +2.04%
    row('D@x', { open: 10, last: 10, prevClose: 10 }), // 都是 0
  ]

  it('日内涨幅 / 跌幅按 (最新价 - 开盘价) / 开盘价', () => {
    expect(refs('intradayGain', rows)).toEqual(['A@x', 'C@x'])
    expect(refs('intradayLose', rows)).toEqual(['B@x'])
    expect(shown(rankHot('intradayGain', rows).rows[0].metric)).toEqual({
      label: '日内涨跌',
      kind: 'percent',
      value: 5,
    })
  })

  it('跳空上涨 / 下跌按 (开盘价 - 昨收) / 昨收；平开的不上榜', () => {
    expect(refs('gapUp', rows)).toEqual(['A@x', 'C@x'])
    expect(refs('gapDown', rows)).toEqual(['B@x'])
    expect(rankHot('gapDown', rows).rows[0].metric?.value).toBeCloseTo(-9.0909, 3)
  })

  it('数据源整张表都没给开盘价：写缺什么，不拿 0 或别的口径顶上', () => {
    const result = rankHot('intradayGain', SNAPSHOT)
    expect(result.rows).toEqual([])
    expect(result.missing).toBe('「日内涨幅榜」要用开盘价，这个数据源没给。')
    expect(rankHot('gapUp', SNAPSHOT).missing).toContain('开盘价')
    // 有开盘价、没有昨收：缺的是昨收。
    expect(rankHot('gapUp', [row('A@x', { open: 1, last: 1 })]).missing).toBe(
      '「跳空上涨榜」要用昨收价，这个数据源没给。',
    )
  })

  it('有数据、但没有符合的行是空榜，不是缺数据', () => {
    const flat = [row('D@x', { open: 10, last: 10, prevClose: 10 })]
    expect(rankHot('gapUp', flat)).toEqual({ rows: [], missing: null })
    expect(rankHot('gain', [])).toEqual({ rows: [], missing: null })
  })
})

describe('热门榜：涨停榜', () => {
  const pool = rowsFromLimitUp([
    { symbol: '600519.XSHG', name: 'A', price: 10, changePercent: 10, amount: 5e8, streak: 1, firstSealedAt: 1_000 },
    { symbol: '000001.XSHE', name: 'B', price: 11, changePercent: 10, amount: 1e8, streak: 3, firstSealedAt: 3_000 },
    { symbol: '300750.XSHE', name: 'C', price: 12, changePercent: 20, amount: 2e8, streak: 3, firstSealedAt: 2_000 },
    { symbol: '920992.BJSE', name: 'D', price: 13, changePercent: 30, amount: 3e8, streak: null, firstSealedAt: null },
  ])

  it('连板多的在前，同样连板数封板早的在前，没有封板时间的排最后；没有连板数当 1 板', () => {
    expect(refs('limitUp', pool)).toEqual(['300750.XSHE', '000001.XSHE', '600519.XSHG', '920992.BJSE'])
    expect(shown(rankHot('limitUp', pool).rows[0].metric)).toEqual({ label: '连板', kind: 'streak', value: 3 })
    expect(rankHot('limitUp', pool).rows[3].metric?.value).toBe(1)
  })

  it('涨停榜也能按交易所筛', () => {
    expect(refs('limitUp', pool, ['BJSE'])).toEqual(['920992.BJSE'])
  })
})

describe('热门榜：数据换成行', () => {
  it('快照的行：代码、交易所从品种里拆，板块认得才留；缺的列是 null 不是 0', () => {
    const [first, second] = rowsFromSnapshot([
      {
        symbol: '688981.XSHG',
        name: 'SMIC',
        board: 'star',
        last: 80.5,
        changePercent: 1.2,
        amount: 7e8,
        volume: 8e6,
        turnoverRate: null,
      },
      { symbol: '600519.XSHG', name: '*ST Moutai', board: 'weird', last: null },
      { name: '没有代码的行' },
    ])
    expect(first).toMatchObject({
      ref: '688981.XSHG',
      code: '688981',
      venue: 'XSHG',
      board: 'star',
      last: 80.5,
      turnoverRate: null,
    })
    expect(first.open).toBeNull()
    expect(second).toMatchObject({ board: 'main', flags: ['delist_risk'], last: null, changePercent: null })
    expect(rowsFromSnapshot([{ name: 'x' }])).toEqual([])
  })

  it('加密：只取稳定币计价、有 24 小时行情的品种，名字用基础币；实时报价盖过目录里的', () => {
    const inst = (code: string, quote: string, category: Instrument['category'] = 'crypto'): Instrument =>
      ({
        ref: `${code}.BINANCE`,
        code,
        symbol: code,
        venue: 'BINANCE',
        category,
        product: 'spot',
        base: code.slice(0, 3),
        quote,
        precision: 2,
        tickSize: 0.01,
      }) as Instrument
    const quote = (last: number, changePercent: number): Quote24h => ({ last, changePercent, quoteVolume: last * 10 })
    const rows = rowsFromDirectory(
      [inst('BTCUSDT', 'USDT'), inst('ETHBTC', 'BTC'), inst('SOLUSDT', 'USDT'), inst('AAPLUSDT', 'USDT', 'stocks')],
      new Map([
        ['BTCUSDT.BINANCE', quote(100, 1)],
        ['ETHBTC.BINANCE', quote(1, 1)],
        ['AAPLUSDT.BINANCE', quote(1, 1)],
      ]),
      new Map([['BTCUSDT.BINANCE', quote(110, 2)]]),
    )
    expect(rows.map((item) => [item.ref, item.name, item.last, item.changePercent, item.amount])).toEqual([
      ['BTCUSDT.BINANCE', 'BTC', 110, 2, 1100],
    ])
    // 数据源没给开盘价：日内榜写原因。
    expect(rankHot('intradayGain', rows).missing).toContain('开盘价')
  })
})

describe('热门榜：选择的存法', () => {
  it('市场:榜单存一个文本，交易所逗号隔开；认不得的、榜单不属于这个市场的当没选', () => {
    expect(encodeHot({ market: 'cn', list: 'limitUp' })).toBe('cn:limitUp')
    expect(parseHot('cn:limitUp', 'XSHG,BJSE')).toEqual({ market: 'cn', list: 'limitUp', venues: ['XSHG', 'BJSE'] })
    expect(parseHot('crypto:gain', '')).toEqual({ market: 'crypto', list: 'gain', venues: [] })
    expect(parseHot('', '')).toBeNull()
    expect(parseHot('crypto:turnover', '')).toBeNull()
    expect(parseHot('us:gain', '')).toBeNull()
    expect(parseHot(undefined, undefined)).toBeNull()
  })

  it('每个市场有哪些榜、各取哪个数据集', () => {
    expect(hotListsOf('cn').map((list) => list.id)).toEqual([
      'volume',
      'gain',
      'lose',
      'intradayGain',
      'intradayLose',
      'gapUp',
      'gapDown',
      'turnover',
      'limitUp',
    ])
    expect(hotListsOf('crypto').map((list) => list.id)).toEqual([
      'volume',
      'gain',
      'lose',
      'intradayGain',
      'intradayLose',
      'gapUp',
      'gapDown',
    ])
    expect(datasetOf('cn', 'gain')).toBe('cn.snapshot')
    expect(datasetOf('cn', 'limitUp')).toBe('cn.limitUp')
    expect(datasetOf('crypto', 'gain')).toBeNull()
  })
})
