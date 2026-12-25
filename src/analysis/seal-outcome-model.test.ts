// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { downIndustries, outcomeOf, outcomeStocks } from './seal-outcome-model'

const at = (day: string, clock: string) => Date.parse(`2026-12-${day}T${clock}:00+08:00`)
const prev = (symbol: string, clock: string, changePercent: number, prevStreak: number) => ({
  symbol,
  name: symbol,
  prevSealedAt: at('24', clock),
  changePercent,
  prevStreak,
})
const stocks = outcomeStocks({
  prev: [prev('a', '09:31', 0.1, 1), prev('b', '09:40', -0.04, 1), prev('c', '14:00', -0.1, 3)],
  limitUp: [{ symbol: 'a', name: 'a', firstSealedAt: at('25', '09:35'), streak: 2 }],
  broken: [{ symbol: 'x', name: 'x', firstSealedAt: at('25', '09:50'), price: 9.5, limitPrice: 10 }],
  limitDown: [{ symbol: 'c', name: 'c', industry: '地产' }],
})

describe('打板赚不赚的数', () => {
  it('在涨停价上买：昨天的看今天涨跌幅，今天还封着的是 0，炸了的是现价离涨停价多少', () => {
    expect(stocks.map((stock) => [stock.code, stock.when, Math.round(stock.gain * 10) / 10, stock.held])).toEqual([
      ['a', 'prev', 10, true],
      ['b', 'prev', -4, false],
      ['c', 'prev', -10, false],
      ['a', 'today', 0, true],
      ['x', 'today', -5, false],
    ])
    expect(stocks[2]!.down).toBe(true)
  })

  it('框一段时间只算那一段封上的', () => {
    const morning = outcomeOf(stocks, 0, 30)
    expect(morning.prev).toMatchObject({ count: 2, won: 1, again: 1, down: 0 })
    expect(morning.prev.gain).toBeCloseTo(3)
    expect(morning.today).toMatchObject({ count: 2, held: 1, broken: 1 })
    expect(morning.worst.map((stock) => stock.code)).toEqual(['x', 'b'])
    expect(outcomeOf(stocks, 60, 90).prev).toMatchObject({ count: 0, gain: null })
  })

  it('按昨天几板分开，3 板以上合成一档', () => {
    expect(
      outcomeOf(stocks, 0, 240).tiers.map((tier) => [tier.tier, tier.count, tier.gain && Math.round(tier.gain)]),
    ).toEqual([
      [1, 2, 3],
      [2, 0, null],
      [3, 1, -10],
    ])
  })

  it('跌停最多的行业排在前面，没写行业的不算', () => {
    const rows = [{ industry: '汽车' }, { industry: '地产' }, { industry: '汽车' }, { industry: null }]
    expect(downIndustries(rows)).toEqual([
      { industry: '汽车', count: 2 },
      { industry: '地产', count: 1 },
    ])
  })
})
