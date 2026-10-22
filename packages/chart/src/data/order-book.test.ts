// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { DepthUpdate } from './datafeed'
import { OrderBook } from './order-book'

const level = (price: number, amount: number) => ({ price, amount })
const update = (time: number, snapshot: boolean, bids: [number, number][], asks: [number, number][]): DepthUpdate => ({
  time,
  snapshot,
  bids: bids.map(([price, amount]) => level(price, amount)),
  asks: asks.map(([price, amount]) => level(price, amount)),
})

describe('OrderBook', () => {
  it('整本之前的增量没有底，丢掉', () => {
    const book = new OrderBook()
    book.apply(update(1, false, [[99, 1]], [[101, 1]]))
    expect(book.time).toBeNull()
    expect(book.bids.size).toBe(0)
    expect(book.bestBid()).toBeNull()
  })

  it('整本填进来，给出最优买卖价', () => {
    const book = new OrderBook()
    book.apply(
      update(
        1,
        true,
        [
          [99, 2],
          [98, 5],
          [97, 1],
        ],
        [
          [101, 3],
          [102, 4],
        ],
      ),
    )
    expect(book.time).toBe(1)
    expect(book.bestBid()).toBe(99)
    expect(book.bestAsk()).toBe(101)
    expect(book.bids.get(98)).toBe(5)
  })

  it('增量给绝对量：改量、加价位、0 删掉；删不存在的价位不出错', () => {
    const book = new OrderBook()
    book.apply(
      update(
        1,
        true,
        [
          [99, 2],
          [98, 5],
        ],
        [
          [101, 3],
          [102, 4],
        ],
      ),
    )
    book.apply(
      update(
        2,
        false,
        [
          [98, 7],
          [99.5, 1],
          [96, 0],
        ],
        [[101, 0]],
      ),
    )
    expect(book.time).toBe(2)
    expect([...book.bids].sort((a, b) => b[0] - a[0])).toEqual([
      [99.5, 1],
      [99, 2],
      [98, 7],
    ])
    expect([...book.asks]).toEqual([[102, 4]])
    expect(book.bestBid()).toBe(99.5)
    expect(book.bestAsk()).toBe(102)
  })

  it('最优价那一档删掉后，往下找下一档', () => {
    const book = new OrderBook()
    book.apply(
      update(
        1,
        true,
        [
          [99, 2],
          [98, 5],
        ],
        [
          [101, 3],
          [103, 4],
        ],
      ),
    )
    expect(book.bestBid()).toBe(99)
    book.apply(
      update(
        2,
        false,
        [[99, 0]],
        [
          [101, 0],
          [102, 1],
        ],
      ),
    )
    expect(book.bestBid()).toBe(98)
    expect(book.bestAsk()).toBe(102)
    book.apply(update(3, false, [[98, 0]], []))
    expect(book.bestBid()).toBeNull()
  })

  it('新的整本清掉旧的', () => {
    const book = new OrderBook()
    book.apply(
      update(
        1,
        true,
        [
          [99, 2],
          [98, 5],
        ],
        [[101, 3]],
      ),
    )
    book.apply(update(2, true, [[50, 1]], [[51, 1]]))
    expect([...book.bids]).toEqual([[50, 1]])
    expect(book.bestBid()).toBe(50)
    expect(book.bestAsk()).toBe(51)
  })
})
