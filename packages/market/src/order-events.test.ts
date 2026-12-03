// SPDX-License-Identifier: AGPL-3.0-only
import type { OrderEvent } from '@katanaview/chart/datafeed'
import { describe, expect, test } from 'vite-plus/test'
import { OrderEventBook } from './order-events'

const add = (seq: number, orderId: string, side: 'buy' | 'sell', price: number, amount: number): OrderEvent => ({
  seq,
  id: String(seq),
  time: seq,
  kind: 'add',
  orderId,
  side,
  price,
  amount,
})

describe('OrderEventBook', () => {
  test('加单按价位汇总，撤单与成交减量，归零删价位', () => {
    const book = new OrderEventBook()
    const first = book.apply([
      add(1, 'b1', 'buy', 9.98, 500),
      add(2, 'b2', 'buy', 9.98, 300),
      add(3, 's1', 'sell', 10.0, 1000),
    ])
    expect(Object.fromEntries(book.bids)).toEqual({ 9.98: 800 })
    expect(first.depth).toMatchObject({
      snapshot: false,
      bids: [{ price: 9.98, amount: 800 }],
      asks: [{ price: 10, amount: 1000 }],
    })

    book.apply([{ seq: 4, id: '4', time: 4, kind: 'cancel', orderId: 'b1', side: 'buy', price: 9.98, amount: 500 }])
    expect(book.bids.get(9.98)).toBe(300)
    expect(book.remaining('b1')).toBe(0)

    // 部分成交：卖单 s1 被主动买吃掉 400
    const partial = book.apply([
      { seq: 5, id: '5', time: 5, kind: 'trade', price: 10, amount: 400, side: 'buy', sellOrderId: 's1' },
    ])
    expect(book.asks.get(10)).toBe(600)
    expect(partial.trades).toEqual([
      expect.objectContaining({
        price: 10,
        amount: 400,
        side: 'buy',
        before: { bid: 9.98, bidSize: 300, ask: 10, askSize: 1000 },
        after: { bid: 9.98, bidSize: 300, ask: 10, askSize: 600 },
      }),
    ])

    // 全成交：价位删掉，增量里给 0
    const full = book.apply([
      { seq: 6, id: '6', time: 6, kind: 'trade', price: 10, amount: 600, side: 'buy', sellOrderId: 's1' },
    ])
    expect(book.asks.has(10)).toBe(false)
    expect(full.depth?.asks).toEqual([{ price: 10, amount: 0 }])
    expect(full.trades[0].after).toBeUndefined() // 卖方空了，给不了就不填
  })

  test('重复的 seq 跳过（先拉历史再订阅的接缝）', () => {
    const book = new OrderEventBook()
    const events = [add(1, 'b1', 'buy', 9.98, 500)]
    book.apply(events)
    expect(book.apply(events).depth).toBeNull()
    expect(book.bids.get(9.98)).toBe(500)
  })

  test('撤一笔没见过的委托，按事件自带的价位减，不出负数', () => {
    const book = new OrderEventBook()
    book.apply([add(1, 'b1', 'buy', 9.98, 500)])
    book.apply([
      { seq: 2, id: '2', time: 2, kind: 'cancel', orderId: 'unknown', side: 'buy', price: 9.98, amount: 800 },
    ])
    expect(book.bids.has(9.98)).toBe(false)
  })

  test('snapshot 给整本', () => {
    const book = new OrderEventBook()
    expect(book.snapshot()).toBeNull()
    book.apply([add(1, 'b1', 'buy', 9.98, 500), add(2, 's1', 'sell', 10, 100)])
    expect(book.snapshot()).toEqual({
      time: 2,
      snapshot: true,
      bids: [{ price: 9.98, amount: 500 }],
      asks: [{ price: 10, amount: 100 }],
    })
  })
})
