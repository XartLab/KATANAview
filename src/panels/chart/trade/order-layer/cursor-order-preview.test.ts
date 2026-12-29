// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cursorOrders, inferChartCursorOrder } from './cursor-order-preview'

describe('按对齐后的价格推断左右键', () => {
  const book = { bid: 99, ask: 101 }
  const pair = (price: number, last: number, fixed = false) =>
    cursorOrders(price, last, '0.25', book, fixed, false)?.map((o) => [o.side, o.orderType])
  const low = [
    ['buy', 'limit'],
    ['sell', 'stop'],
  ]
  const high = [
    ['sell', 'limit'],
    ['buy', 'stop'],
  ]
  it('盘口两端和价差内按距离，等距按最新价', () => {
    expect(pair(99, 98)).toEqual(low)
    expect(pair(101, 102)).toEqual(high)
    expect(pair(99.75, 98)).toEqual(low)
    expect(pair(100.25, 102)).toEqual(high)
    expect(pair(100.11, 99)).toEqual(high)
    expect(pair(100, 101)).toEqual(low)
  })
  it('固定左右键只看现价，无盘口也能按最新价判断', () => {
    expect(pair(99, 98, true)).toEqual([
      ['buy', 'stop'],
      ['sell', 'limit'],
    ])
    expect(pair(101, 102, true)).toEqual(low)
    expect(cursorOrders(101.11, 100, '0.25', null, false, true)).toEqual([
      { side: 'sell', price: '101', orderType: 'limit' },
      { side: 'buy', price: '101', orderType: 'stop_limit' },
    ])
    expect(cursorOrders(99, null, '1', null, false, false)).toBeNull()
  })
})

describe('inferChartCursorOrder', () => {
  it('classifies buy below market as limit and buy at/above market as stop or stop_limit', () => {
    expect(inferChartCursorOrder({ side: 'buy', cursorPrice: '99.5', marketPrice: '100', tick: '0.5' })).toEqual({
      side: 'buy',
      orderType: 'limit',
      price: '99.5',
      marketPrice: '100',
      tickDelta: -1,
    })

    expect(inferChartCursorOrder({ side: 'buy', cursorPrice: '101.0', marketPrice: '100', tick: '0.5' })).toEqual({
      side: 'buy',
      orderType: 'stop',
      price: '101',
      marketPrice: '100',
      tickDelta: 2,
    })

    expect(
      inferChartCursorOrder({ side: 'buy', cursorPrice: '101.0', marketPrice: '100', tick: '0.5', stopLimit: true }),
    ).toMatchObject({ orderType: 'stop_limit', tickDelta: 2 })
  })

  it('classifies sell above market as limit and sell at/below market as stop', () => {
    expect(inferChartCursorOrder({ side: 'sell', cursorPrice: '102', marketPrice: '100', tick: '1' })).toMatchObject({
      side: 'sell',
      orderType: 'limit',
      tickDelta: 2,
    })

    expect(inferChartCursorOrder({ side: 'sell', cursorPrice: '98', marketPrice: '100', tick: '1' })).toMatchObject({
      side: 'sell',
      orderType: 'stop',
      tickDelta: -2,
    })

    expect(inferChartCursorOrder({ side: 'buy', cursorPrice: '100', marketPrice: null, tick: '1' })).toBeNull()
  })
})
