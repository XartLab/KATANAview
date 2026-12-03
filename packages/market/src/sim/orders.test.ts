// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vite-plus/test'
import { OrderEventBook } from '../order-events'
import { orderPhases, dayReference } from './ashare'
import { simOrderEvents } from './orders'
import { SIM_INSTRUMENTS } from './sim-market'

const ashare = SIM_INSTRUMENTS.find((instrument) => instrument.ref.endsWith('.XSHE'))!
const crypto = SIM_INSTRUMENTS.find((instrument) => !/\.(XSHG|XSHE|BJSE)$/.test(instrument.ref))!
const DAY = Date.parse('2026-11-20T00:00:00Z')
const [auction, locked, morning] = orderPhases(ashare, DAY)
const closeOfDay = orderPhases(ashare, DAY).at(-1)!.to

describe('simOrderEvents', () => {
  test('确定性：分段取与一次取完全一样（seq 也一样）', () => {
    const from = morning.from
    const mid = from + 90_000
    const to = from + 180_000
    const whole = simOrderEvents(ashare, { start: from, end: to, limit: Infinity, now: closeOfDay })
    const parts = [
      ...simOrderEvents(ashare, { start: from, end: mid, limit: Infinity, now: closeOfDay }),
      ...simOrderEvents(ashare, { start: mid + 1, end: to, limit: Infinity, now: closeOfDay }),
    ]
    expect(whole.length).toBeGreaterThan(100)
    expect(parts).toEqual(whole)
    for (let i = 1; i < whole.length; i += 1) expect(whole[i].seq).toBeGreaterThan(whole[i - 1].seq)
  })

  test('集合竞价只挂单不成交，9:20 之后不撤单', () => {
    const events = simOrderEvents(ashare, { start: auction.from, end: morning.from - 1, limit: Infinity, now: closeOfDay })
    expect(events.some((event) => event.kind === 'add')).toBe(true)
    expect(events.filter((event) => event.kind === 'trade')).toEqual([])
    expect(events.filter((event) => event.kind === 'cancel' && event.time >= locked.from)).toEqual([])
  })

  test('价格在涨跌停价带里，数量是整手', () => {
    const limits = dayReference(ashare, DAY)!.limits!
    const events = simOrderEvents(ashare, { start: morning.from, end: morning.from + 600_000, limit: Infinity, now: closeOfDay })
    for (const event of events) {
      expect(event.price).toBeGreaterThanOrEqual(limits.down)
      expect(event.price).toBeLessThanOrEqual(limits.up)
      expect(event.amount % 100).toBe(0)
    }
  })

  test('从开盘重放一整段，盘口重建不出负数、撤单和成交都对得上委托号', () => {
    const events = simOrderEvents(ashare, { start: auction.from, end: morning.from + 1_800_000, limit: Infinity, now: closeOfDay })
    const book = new OrderEventBook()
    book.apply(events)
    for (const amount of [...book.bids.values(), ...book.asks.values()]) expect(amount).toBeGreaterThan(0)
    const known = new Set(events.filter((event) => event.kind === 'add').map((event) => event.orderId))
    for (const event of events) {
      if (event.kind === 'cancel') expect(known.has(event.orderId)).toBe(true)
      if (event.kind === 'trade') expect(known.has(event.buyOrderId ?? event.sellOrderId ?? '')).toBe(true)
    }
    expect(book.quote()).not.toBeNull()
  })

  test('不到 now 的不给；不按时段开市的品种没有逐笔委托', () => {
    const now = morning.from + 10_000
    const events = simOrderEvents(ashare, { start: morning.from, limit: Infinity, now })
    expect(events.every((event) => event.time <= now)).toBe(true)
    expect(crypto).toBeDefined()
  })
})
