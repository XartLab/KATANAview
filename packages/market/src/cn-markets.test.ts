// SPDX-License-Identifier: AGPL-3.0-only
// A 股分市场（#2368）：归属按代码段与交易所，用的是板块规则 boardOf，这里只测归属与过滤。
import { describe, expect, it } from 'vite-plus/test'
import { classifyCnSymbol, filterPoolsByMarket, inCnMarket, limitUpTierCounts, type CnMarketScope } from './cn-markets'

const marketsOf = (symbol: string) =>
  (['main', 'chinext', 'star', 'bse', 'sh', 'sz'] as const).filter((scope) => inCnMarket(symbol, scope))

describe('市场归属', () => {
  it('沪主板 600/601/603/605：主板 + 沪', () => {
    for (const code of ['600519', '601318', '603259', '605499'])
      expect(marketsOf(`${code}.XSHG`)).toEqual(['main', 'sh'])
  })

  it('科创板 688/689：科创板 + 沪（不是主板）', () => {
    expect(marketsOf('688981.XSHG')).toEqual(['star', 'sh'])
    expect(marketsOf('689009.XSHG')).toEqual(['star', 'sh'])
  })

  it('深主板 000/001/002/003（含原中小板 002）：主板 + 深', () => {
    for (const code of ['000001', '001979', '002594', '003816'])
      expect(marketsOf(`${code}.XSHE`)).toEqual(['main', 'sz'])
  })

  it('创业板 300/301：创业板 + 深', () => {
    expect(marketsOf('300750.XSHE')).toEqual(['chinext', 'sz'])
    expect(marketsOf('301269.XSHE')).toEqual(['chinext', 'sz'])
  })

  it('北交所新代码段 920：只在北交所，不在沪也不在深', () => {
    expect(marketsOf('920001.BJSE')).toEqual(['bse'])
    expect(marketsOf('920819.BJSE')).toEqual(['bse'])
  })

  it('北交所旧代码段（43 / 83 / 87 / 82）板块规则不认（2025-10-09 起全部切到 920）：不在任何分市场里，只在全 A', () => {
    for (const code of ['430047', '832000', '871981', '820000']) {
      expect(classifyCnSymbol(`${code}.BJSE`)).toBeNull()
      expect(marketsOf(`${code}.BJSE`)).toEqual([])
      expect(inCnMarket(`${code}.BJSE`, 'all')).toBe(true)
    }
  })

  it('基金、B 股、指数、不是 ref 的东西不在任何分市场里；全 A 什么都算', () => {
    for (const symbol of ['510300.XSHG', '900948.XSHG', '200011.XSHE', '000001.XSHG', 'a', '']) {
      expect(marketsOf(symbol)).toEqual([])
      expect(inCnMarket(symbol, 'all')).toBe(true)
    }
    expect(inCnMarket(undefined, 'main')).toBe(false)
  })

  it('沪 + 深 + 北交所 与 主板 + 创业板 + 科创板 + 北交所 分的是同一批票，不重不漏', () => {
    const symbols = ['600519.XSHG', '688981.XSHG', '000001.XSHE', '300750.XSHE', '920001.BJSE', '510300.XSHG']
    const count = (scopes: CnMarketScope[]) =>
      symbols.filter((symbol) => scopes.some((scope) => inCnMarket(symbol, scope)))
    expect(count(['sh', 'sz', 'bse'])).toEqual(count(['main', 'chinext', 'star', 'bse']))
    expect(count(['sh', 'sz', 'bse'])).toHaveLength(5)
  })
})

describe('四池按市场切', () => {
  const row = (symbol: string, streak = 1) => ({ symbol, streak })
  const pools = {
    limitUp: [row('600519.XSHG', 3), row('300750.XSHE'), row('688981.XSHG', 2), row('920001.BJSE'), row('900948.XSHG')],
    broken: [row('000001.XSHE')],
    limitDown: [row('920002.BJSE')],
    prevLimitUp: [row('600519.XSHG')],
  }

  it('全 A 原样，不排除任何行', () => {
    expect(filterPoolsByMarket(pools, 'all')).toEqual({ pools, unclassified: 0 })
  })

  it('按市场过滤四个池，认不出板块的票数出来（不悄悄丢）', () => {
    const star = filterPoolsByMarket(pools, 'star')
    expect(star.pools.limitUp.map((r) => r.symbol)).toEqual(['688981.XSHG'])
    expect(star.pools.broken).toEqual([])
    expect(star.unclassified).toBe(1) // 900948 B 股
    expect(filterPoolsByMarket(pools, 'bse').pools.limitDown.map((r) => r.symbol)).toEqual(['920002.BJSE'])
    expect(filterPoolsByMarket(pools, 'sh').pools.limitUp.map((r) => r.symbol)).toEqual(['600519.XSHG', '688981.XSHG'])
    expect(filterPoolsByMarket(pools, 'sz').pools.broken.map((r) => r.symbol)).toEqual(['000001.XSHE'])
  })
})

describe('涨停池按连板数分档', () => {
  it('首板（0、null 都算首板）、2 板、3 板、4 板及以上', () => {
    const rows = [
      { streak: 1 },
      { streak: 0 },
      { streak: null },
      { streak: 2 },
      { streak: 3 },
      { streak: 4 },
      { streak: 9 },
    ]
    expect(limitUpTierCounts(rows)).toEqual({ tier1: 3, tier2: 1, tier3: 1, tier4Plus: 2 })
  })
})
