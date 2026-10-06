import { describe, expect, it } from 'vitest'
import type { Trade } from '@katanaview/chart'
import { TradeTally, bestBidIndex, defaultGrouping, domRows, formatAmount, formatDelta, groupSide, groupingOptions, heat, priceDecimals, topForCenter } from './dom-model'

const trade = (price: number, amount: number, side: Trade['side']): Trade => ({ id: `${price}-${amount}-${side}`, time: 0, price, amount, side })

describe('DOM 模型', () => {
  it('可选档位是最小变动价位的 1、2、5 倍数，到价格的 1% 为止；默认取最接近万分之一价格的那一档', () => {
    const options = groupingOptions(0.1, 93_860)
    expect(options.slice(0, 7)).toEqual([1, 2, 5, 10, 20, 50, 100])
    expect(options.at(-1)! * 0.1).toBeLessThanOrEqual(938.6)
    // OpenMarket 截图：BTC 93860 时默认 10 美元一档。
    expect(defaultGrouping(options, 0.1, 93_860) * 0.1).toBe(10)
    expect(defaultGrouping(groupingOptions(0.00001, 0.24), 0.00001, 0.24)).toBe(2)
  })

  it('价位小数位跟着档位走', () => {
    expect(priceDecimals(1, 1)).toBe(1)
    expect(priceDecimals(1, 5)).toBe(1)
    expect(priceDecimals(1, 10)).toBe(0)
    expect(priceDecimals(1, 100)).toBe(0)
    expect(priceDecimals(5, 20)).toBe(4)
  })

  it('合并：买单往下归、卖单往上归，同一档的量加起来', () => {
    const bids = groupSide(new Map([[93_859.9, 1], [93_855.0, 2], [93_850.0, 4]]), 0.1, 100, 'bid')
    expect([...bids]).toEqual([[9385, 7]])
    const asks = groupSide(new Map([[93_860.1, 1], [93_869.9, 2], [93_870.0, 4]]), 0.1, 100, 'ask')
    expect([...asks].sort()).toEqual([[9387, 7]])
    expect(bestBidIndex(bids)).toBe(9385)
  })

  it('主动买往上归到卖方一侧、主动卖往下归到买方一侧；方向不明的不计；换档位不丢数', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(93_860.5, 1, 'buy'), trade(93_860.5, 2, 'sell'), trade(93_861, 3, 'unknown')])
    const ten = tally.grouped(100)
    expect(ten.get(9387)).toMatchObject({ buy: 1, sell: 0 })
    expect(ten.get(9386)).toMatchObject({ buy: 0, sell: 2 })
    const one = tally.grouped(1)
    expect(one.get(938_605)).toMatchObject({ buy: 1, sell: 2 })
    expect(one.get(938_605)!.buyQuote).toBeCloseTo(93_860.5)
  })

  it('行：连续的价梯，从最上面一行往下；买一那行标出来；没有的格子是 null；Delta 是 (买 − 卖) / (买 + 卖)', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(93_870, 2.3, 'buy'), trade(93_870, 1.9, 'sell'), trade(93_860, 2, 'sell')])
    const rows = domRows({
      bids: new Map([[93_860, 26.14], [93_850, 30.19]]),
      asks: new Map([[93_870, 1.49], [93_880, 1.88]]),
      tally, tick: 0.1, step: 100, units: 'base', top: 9388, count: 5,
    })
    expect(rows.map((row) => Math.round(row.price))).toEqual([93_880, 93_870, 93_860, 93_850, 93_840])
    expect(rows.map((row) => row.best)).toEqual([false, false, true, false, false])
    expect(rows[0]).toMatchObject({ ask: 1.88, bid: null, buys: null, sells: null, delta: null })
    expect(rows[1]).toMatchObject({ ask: 1.49, buys: 2.3, sells: 1.9 })
    expect(rows[1].delta).toBeCloseTo(0.4 / 4.2)
    expect(rows[2]).toMatchObject({ bid: 26.14, buys: null, sells: 2, delta: -1 })
    expect(rows[4]).toMatchObject({ bid: null, ask: null })
  })

  it('美元单位：盘口按价位折算，成交按成交价折算；Delta 不随单位变', () => {
    const tally = new TradeTally(0.1)
    tally.add([trade(100, 1, 'buy'), trade(100, 3, 'sell')])
    const [row] = domRows({ bids: new Map([[100, 2]]), asks: new Map(), tally, tick: 0.1, step: 1, units: 'usd', top: 1000, count: 1 })
    expect(row.bid).toBeCloseTo(200)
    expect(row.buys).toBeCloseTo(100)
    expect(row.sells).toBeCloseTo(300)
    expect(row.delta).toBeCloseTo(-0.5)
  })

  it('回中间：买一落在第 middle 行', () => {
    const top = topForCenter(9386, 3)
    const rows = domRows({ bids: new Map([[93_860, 1]]), asks: new Map(), tally: new TradeTally(0.1), tick: 0.1, step: 100, units: 'base', top, count: 7 })
    expect(rows.findIndex((row) => row.best)).toBe(3)
  })

  it('热力：相对最大深度；灵敏度 50 是线性，调高小单更亮，调低只剩大墙', () => {
    expect(heat(50, 100, 50)).toBeCloseTo(0.5)
    expect(heat(50, 100, 100)).toBeGreaterThan(0.8)
    expect(heat(50, 100, 0)).toBeLessThan(0.1)
    expect(heat(100, 100, 0)).toBe(1)
    expect(heat(0, 100, 50)).toBe(0)
    expect(heat(5, 0, 50)).toBe(0)
  })

  it('数字的显示', () => {
    expect(formatAmount(13.168)).toBe('13.17')
    expect(formatAmount(1234)).toBe('1234')
    expect(formatAmount(26_140)).toBe('26.1K')
    expect(formatAmount(2_520_000)).toBe('2.52M')
    expect(formatDelta(0.095)).toBe('+10%')
    expect(formatDelta(-1)).toBe('−100%')
    expect(formatDelta(0)).toBe('0%')
  })
})
