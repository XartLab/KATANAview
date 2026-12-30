// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { createSimFeed } from './sim-feed'
import { OrderEventBook } from '../order-events'
import { SimOrderQueue } from './live-orders'

it('SIM1 首单先成交，增量补尾、撤尾，下一份整本重置排队', () => {
  const sim = new SimOrderQueue()
  const book = new OrderEventBook()
  const depth = (amount: number, snapshot = false) =>
    sim.depth({ time: 1, snapshot, bids: [{ price: 100, amount }], asks: [] })
  book.apply(depth(10, true))
  const [a, b] = book.restingOrders()
  const fills = sim.trades([{ id: 'print', side: 'sell', time: 2, price: 100, amount: 3 }])
  book.apply(fills)
  expect(fills).toMatchObject([
    { kind: 'trade', buyOrderId: a.id, amount: 2 },
    { kind: 'trade', buyOrderId: b.id, amount: 1 },
  ])
  expect(book.restingOrders()).toMatchObject([{ id: b.id, remaining: 7 }])
  book.apply(depth(11))
  const tail = book.restingOrders()[1]
  const events = depth(8)
  expect(events).toMatchObject([{ kind: 'cancel', orderId: tail.id, amount: 3 }])
  book.apply(events)
  expect(book.bids.get(100)).toBe(8)
  book.apply(depth(0))
  expect(book.restingOrders()).toEqual([])
  const reset = new OrderEventBook()
  reset.apply(depth(15, true))
  expect(reset.bids.get(100)).toBe(15)
})

it('SIM1 连续行情跨价后，两侧逐档余量、成交量与源数据一致，无浮点残档', () => {
  let now = Date.parse('2026-11-20T01:32:00Z')
  const callbacks = new Set<() => void>()
  const feed = createSimFeed({
    now: () => now,
    every: (_, fn) => {
      callbacks.add(fn)
      return () => callbacks.delete(fn)
    },
  })
  const book = new OrderEventBook()
  const bid = new Map<number, number>(),
    ask = new Map<number, number>()
  const request = { symbol: 'SIM1USDT-PERP.SIM', withOrders: true }
  let filled = 0
  let prints = 0
  const stopDepth = feed.subscribeDepth!(request, (u) => {
    const step = book.apply(u.orderEvents!)
    filled = step.trades.reduce((a, b) => a + b.amount, 0)
    for (const [levels, side] of [
      [u.bids, bid],
      [u.asks, ask],
    ] as const) {
      for (const { price, amount } of levels)
        if (amount > 0) side.set(price, amount)
        else side.delete(price)
    }
    for (const [expected, actual] of [
      [bid, book.bids],
      [ask, book.asks],
    ] as const) {
      expect(actual.size).toBe(expected.size)
      const mismatch = [...expected].find(
        ([price, amount]) => !actual.has(price) || Math.abs(actual.get(price)! - amount) > 1e-10,
      )
      expect(mismatch).toBeUndefined()
    }
  })
  const stopTrades = feed.subscribeTrades!(request, (trades) => {
    prints += trades.length
    expect(filled).toBeCloseTo(
      trades.reduce((a, b) => a + b.amount, 0),
      10,
    )
  })
  for (let i = 0; i < 100; i++) {
    now += 100
    for (const tick of callbacks) tick()
  }
  expect(prints).toBeGreaterThan(0)
  stopDepth()
  stopTrades()
})
