// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  breadthOf,
  capQuintiles,
  exchangeOf,
  groupKeyOf,
  groupStats,
  median,
  mostLimits,
  sizeOf,
  stocksOf,
  strongestWeakest,
  topByAmount,
  type GalaxyStock,
} from './cn-galaxy-model'

/** 2026-12-24（周四，交易日）北京时间 11:00。 */
const AT = Date.parse('2026-12-24T11:00:00+08:00')

const row = (symbol: string, board: string, changePercent: number | null, extra: Record<string, unknown> = {}) => ({
  symbol,
  name: `S${symbol.slice(0, 6)}`,
  board,
  last: 10,
  changePercent,
  amount: 1e8,
  marketCap: 1e10,
  ...extra,
})

describe('快照行换成点', () => {
  it('主板按场所分沪深，其余板块照原样', () => {
    expect(exchangeOf('600000.XSHG', 'main')).toBe('shMain')
    expect(exchangeOf('000001.XSHE', 'main')).toBe('szMain')
    expect(exchangeOf('300750.XSHE', 'chinext')).toBe('chinext')
    expect(exchangeOf('920001.BJSE', 'bse')).toBe('bse')
    expect(exchangeOf('600000.XSHG', null)).toBeNull()
  })

  it('涨停与涨跌档走市场包的口径：前收 10 元的主板票 11 元是涨停', () => {
    const [stock] = stocksOf([row('600000.XSHG', 'main', 10, { last: 11, prevClose: 10 })], AT)
    expect(stock!.limit).toBe('up')
    expect(stock!.band).toBe('limitUp')
  })

  it('没有总市值的用流通市值顶上并标出来；都没有是 null', () => {
    const [a, b] = stocksOf(
      [
        row('600000.XSHG', 'main', 1, { marketCap: null, floatMarketCap: 5e9 }),
        row('600001.XSHG', 'main', 1, { marketCap: null, floatMarketCap: null }),
      ],
      AT,
    )
    expect(a).toMatchObject({ cap: 5e9, capIsFloat: true })
    expect(b).toMatchObject({ cap: null, capIsFloat: false })
  })

  it('没有代码的行丢掉；没有名字用代码', () => {
    const stocks = stocksOf([{ name: 'x' }, { symbol: '600000.XSHG', board: 'main' }], AT)
    expect(stocks.map((stock) => stock.name)).toEqual(['600000.XSHG'])
  })
})

describe('市值五分位', () => {
  it('按当天全市场排：10 只各两只一档，最小的是第 1 档、最大的是第 5 档', () => {
    const stocks = stocksOf(
      Array.from({ length: 10 }, (_, i) => row(`60000${i}.XSHG`, 'main', 1, { marketCap: (i + 1) * 1e9 })),
      AT,
    )
    const q = capQuintiles(stocks)
    expect([...q.values()]).toEqual([1, 1, 2, 2, 3, 3, 4, 4, 5, 5])
    expect(groupKeyOf(stocks[9]!, 'cap', q)).toBe('q5')
  })

  it('分档跟着当天的分布走，不写死金额：整体放大十倍分档不变', () => {
    const base = Array.from({ length: 7 }, (_, i) => row(`60000${i}.XSHG`, 'main', 1, { marketCap: (i + 1) * 1e9 }))
    const big = base.map((item) => ({ ...item, marketCap: item.marketCap * 10 }))
    expect([...capQuintiles(stocksOf(big, AT))]).toEqual([...capQuintiles(stocksOf(base, AT))])
  })

  it('没有市值的不进任何一档', () => {
    const stocks = stocksOf([row('600000.XSHG', 'main', 1, { marketCap: null })], AT)
    expect(groupKeyOf(stocks[0]!, 'cap', capQuintiles(stocks))).toBeNull()
  })
})

describe('读数', () => {
  it('上涨 / 平 / 下跌、涨停 / 跌停家数、中位涨跌幅', () => {
    const stocks = stocksOf(
      [
        row('600000.XSHG', 'main', 10, { last: 11, prevClose: 10 }),
        row('600001.XSHG', 'main', 2),
        row('600002.XSHG', 'main', 0),
        row('600003.XSHG', 'main', -1),
        row('600004.XSHG', 'main', -10, { last: 9, prevClose: 10 }),
        row('600005.XSHG', 'main', null),
      ],
      AT,
    )
    expect(breadthOf(stocks)).toEqual({
      count: 6,
      up: 2,
      flat: 1,
      down: 2,
      limitUp: 1,
      limitDown: 1,
      median: 0,
      amount: 6e8,
    })
  })

  it('中位数：偶数个取中间两个的平均；空的是 null', () => {
    expect(median([3, 1, 2, 4])).toBe(2.5)
    expect(median([])).toBeNull()
  })
})

describe('图下的答案', () => {
  const stocks = stocksOf(
    [
      row('600000.XSHG', 'main', 3),
      row('000001.XSHE', 'main', 1),
      row('300750.XSHE', 'chinext', 5, { amount: 9e9 }),
      row('688981.XSHG', 'star', -4, { amount: 5e9 }),
      row('920001.BJSE', 'bse', -1),
    ],
    AT,
  )
  const stats = groupStats(stocks, 'exchange', new Map())

  it('最强按中位涨跌幅从高到低，最弱从低到高，两边不重复', () => {
    const { strongest, weakest } = strongestWeakest(stats)
    expect(strongest.map((stat) => stat.key)).toEqual(['chinext', 'shMain', 'szMain'])
    expect(weakest.map((stat) => stat.key)).toEqual(['star', 'bse'])
  })

  it('同中位数涨停多的在前', () => {
    const tie = [
      { key: 'a', ...breadthOf([]), median: 1, limitUp: 0 },
      { key: 'b', ...breadthOf([]), median: 1, limitUp: 3 },
    ]
    expect(strongestWeakest(tie, 1).strongest.map((stat) => stat.key)).toEqual(['b'])
  })

  it('成交额最大的几只', () => {
    expect(topByAmount(stocks, 2).map((stock) => stock.ref)).toEqual(['300750.XSHE', '688981.XSHG'])
  })
})

describe('涨跌停最多的团（涨跌档分组下的答案）', () => {
  const stat = (key: string, count: number, limitUp: number, limitDown = 0) => ({
    key,
    ...breadthOf([]),
    count,
    limitUp,
    limitDown,
  })
  it('按家数从多到少，同家数比例高的在前，0 家的不列', () => {
    const stats = [stat('a', 100, 3), stat('b', 10, 3), stat('c', 50, 5), stat('d', 20, 0)]
    expect(mostLimits(stats, 'up').map((item) => item.key)).toEqual(['c', 'b', 'a'])
  })
  it('跌停看 limitDown；一家都没有是空的', () => {
    expect(mostLimits([stat('a', 10, 1, 2), stat('b', 10, 0, 4)], 'down').map((item) => item.key)).toEqual(['b', 'a'])
    expect(mostLimits([stat('a', 10, 1)], 'down')).toEqual([])
  })
})

describe('大小口径', () => {
  it('总市值或成交额；没有数是 0（星系不画）', () => {
    const stock = { cap: 5, amount: null } as GalaxyStock
    expect(sizeOf(stock, 'cap')).toBe(5)
    expect(sizeOf(stock, 'amount')).toBe(0)
  })
})
