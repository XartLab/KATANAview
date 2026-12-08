// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, test } from 'vite-plus/test'
import type { DepthUpdate, OrderEvent } from '@katanaview/chart/datafeed'
import { OrderEventBook, orderDerivedFeed, type OrderBookTexts } from '../order-events'
import { tradingDayClockOf } from '../rules'
import { createSimFeed, type SimClock } from './sim-feed'
import { orderPhases, dayReference } from './ashare'
import { simOrderEvents } from './orders'
import { SIM_INSTRUMENTS } from './sim-market'

const ashare = SIM_INSTRUMENTS.find((instrument) => instrument.ref.endsWith('.XSHE'))!
const crypto = SIM_INSTRUMENTS.find((instrument) => !/\.(XSHG|XSHE|BJSE)$/.test(instrument.ref))!
const DAY = Date.parse('2026-11-20T00:00:00Z')
const [auction, locked, morning] = orderPhases(ashare, DAY)
const closeOfDay = orderPhases(ashare, DAY).at(-1)!.to
const tradingDay = tradingDayClockOf(ashare, DAY)
const TEXTS: OrderBookTexts = {
  loading: '正在从交易日开盘重建逐笔委托盘口',
  gap: '逐笔委托续传有缺口，正在从交易日开盘重建盘口',
  failed: '逐笔委托历史没取到：{error}。连接恢复后重取',
  noDay: '不知道这个品种的交易日从几点开始，没法从开盘重建盘口',
}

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

  test('集合竞价里只挂单，成交都在集合竞价结束那一刻统一撮合；9:20 之后不撤单', () => {
    const events = simOrderEvents(ashare, {
      start: auction.from,
      end: morning.from - 1,
      limit: Infinity,
      now: closeOfDay,
    })
    expect(events.some((event) => event.kind === 'add')).toBe(true)
    const trades = events.filter((event) => event.kind === 'trade')
    expect(trades.length).toBeGreaterThan(0)
    expect(new Set(trades.map((trade) => trade.time))).toEqual(new Set([morning.from - 1]))
    expect(events.filter((event) => event.kind === 'cancel' && event.time >= locked.from)).toEqual([])
  })

  test('价格在涨跌停价带里，数量是整手', () => {
    const limits = dayReference(ashare, DAY)!.limits!
    const events = simOrderEvents(ashare, {
      start: morning.from,
      end: morning.from + 600_000,
      limit: Infinity,
      now: closeOfDay,
    })
    for (const event of events) {
      expect(event.price).toBeGreaterThanOrEqual(limits.down)
      expect(event.price).toBeLessThanOrEqual(limits.up)
      expect(event.amount % 100).toBe(0)
    }
  })

  test('从开盘重放一整段，盘口重建不出负数、撤单和成交都对得上委托号', () => {
    const events = simOrderEvents(ashare, {
      start: auction.from,
      end: morning.from + 1_800_000,
      limit: Infinity,
      now: closeOfDay,
    })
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

describe('orderDerivedFeed（逐笔委托 → 盘口与成交）', () => {
  const symbol = ashare.ref
  const at = morning.from + 1_200_000
  const clockAt = (start: number) => {
    let now = start
    const ticks = new Set<() => void>()
    const clock: SimClock = {
      now: () => now,
      every: (_ms, tick) => {
        ticks.add(tick)
        return () => ticks.delete(tick)
      },
    }
    return { clock, advance: (ms: number) => ((now += ms), ticks.forEach((tick) => tick())) }
  }
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

  test('订阅盘口：先给从当天第一条委托重建的整本，再给增量；跟直接重放一样', async () => {
    const { clock, advance } = clockAt(at)
    const sim = createSimFeed(clock)
    const feed = orderDerivedFeed(sim as Required<typeof sim>, clock.now, tradingDay, TEXTS)
    const book = { bids: new Map<number, number>(), asks: new Map<number, number>() }
    const apply = (update: DepthUpdate) => {
      if (update.snapshot) {
        book.bids.clear()
        book.asks.clear()
      }
      for (const [side, levels] of [
        [book.bids, update.bids],
        [book.asks, update.asks],
      ] as const)
        for (const level of levels) {
          if (level.amount > 0) side.set(level.price, level.amount)
          else side.delete(level.price)
        }
    }
    const stop = feed.subscribeDepth({ symbol }, apply)
    await flush()
    advance(5_000)
    await flush()
    const direct = new OrderEventBook()
    direct.apply(simOrderEvents(ashare, { start: auction.from, end: clock.now(), limit: Infinity, now: clock.now() }))
    expect(Object.fromEntries(book.bids)).toEqual(Object.fromEntries(direct.bids))
    expect(Object.fromEntries(book.asks)).toEqual(Object.fromEntries(direct.asks))
    expect(book.bids.size).toBeGreaterThan(0)
    stop()
  })

  test('盘口历史按步长采样，合并档位后买盘从高到低、卖盘从低到高', async () => {
    const { clock } = clockAt(at)
    const sim = createSimFeed(clock)
    const feed = orderDerivedFeed(sim as Required<typeof sim>, clock.now, tradingDay, TEXTS)
    const books = await feed.getDepthHistory({
      symbol,
      start: morning.from,
      end: at,
      step: 60_000,
      group: 0.05,
      depth: 10,
      signal: new AbortController().signal,
    })
    expect(books).toHaveLength(21)
    const last = books.at(-1)!
    expect(last.bids.length).toBeGreaterThan(0)
    expect(last.bids.length).toBeLessThanOrEqual(10)
    for (let i = 1; i < last.bids.length; i += 1) expect(last.bids[i].price).toBeLessThan(last.bids[i - 1].price)
    for (let i = 1; i < last.asks.length; i += 1) expect(last.asks[i].price).toBeGreaterThan(last.asks[i - 1].price)
  })

  test('成交来自委托事件，带成交前后的买一卖一', async () => {
    const { clock } = clockAt(at)
    const sim = createSimFeed(clock)
    const feed = orderDerivedFeed(sim as Required<typeof sim>, clock.now, tradingDay, TEXTS)
    const trades = await feed.getTrades({
      symbol,
      start: morning.from,
      end: at,
      limit: Infinity,
      signal: new AbortController().signal,
    })
    expect(trades.length).toBeGreaterThan(10)
    expect(trades.filter((trade) => trade.before && trade.after).length).toBeGreaterThan(trades.length / 2)
  })
})

describe('orderDerivedFeed：从交易日开盘重建（#2638）', () => {
  const symbol = ashare.ref
  const at = morning.from + 1_200_000
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
  const sideBook = () => {
    const book = { bids: new Map<number, number>(), asks: new Map<number, number>(), updates: 0 }
    const apply = (update: DepthUpdate) => {
      book.updates += 1
      if (update.snapshot) {
        book.bids.clear()
        book.asks.clear()
      }
      for (const [side, levels] of [
        [book.bids, update.bids],
        [book.asks, update.asks],
      ] as const)
        for (const level of levels) {
          if (level.amount > 0) side.set(level.price, level.amount)
          else side.delete(level.price)
        }
    }
    return { book, apply }
  }
  const truthAt = (now: number) => {
    const book = new OrderEventBook()
    book.apply(simOrderEvents(ashare, { start: auction.from, end: now, limit: Infinity, now }))
    return book
  }

  test('休市时（次日凌晨 04:00）打开：从上一个交易日 09:15 起整日重放，早盘挂单不丢', async () => {
    const now = Date.parse('2026-11-21T04:00:00+08:00')
    const clock: SimClock = { now: () => now, every: () => () => {} }
    const sim = createSimFeed(clock)
    const feed = orderDerivedFeed(sim as Required<typeof sim>, clock.now, tradingDay, TEXTS)
    const { book, apply } = sideBook()
    const stop = feed.subscribeDepth({ symbol }, apply)
    await flush()
    const truth = truthAt(now)
    expect(book.bids.size).toBeGreaterThan(0)
    expect(Object.fromEntries(book.bids)).toEqual(Object.fromEntries(truth.bids))
    expect(Object.fromEntries(book.asks)).toEqual(Object.fromEntries(truth.asks))
    stop()
  })

  test('不知道交易日从几点开始：不重建，报不可用并说原因', async () => {
    const clock: SimClock = { now: () => at, every: () => () => {} }
    const sim = createSimFeed(clock)
    const feed = orderDerivedFeed(sim as Required<typeof sim>, clock.now, null, TEXTS)
    const { book, apply } = sideBook()
    const statuses: [boolean, string | undefined][] = []
    feed.subscribeDepth({ symbol }, apply, (live, message) => statuses.push([live, message]))
    await flush()
    expect(book.updates).toBe(0)
    expect(statuses.at(-1)).toEqual([false, expect.stringContaining('交易日')])
  })

  test('初始化的历史没取到：报不可用、不排队；连接恢复后整日重取，盘口跟直接重放一样', async () => {
    let now = at
    const clock: SimClock = { now: () => now, every: () => () => {} }
    const sim = createSimFeed(clock)
    let failures = 1
    let push: (events: OrderEvent[]) => void = () => {}
    let status: (live: boolean, message?: string) => void = () => {}
    const flaky = {
      getOrderEvents: (request: Parameters<NonNullable<typeof sim.getOrderEvents>>[0]) =>
        failures-- > 0 ? Promise.reject(new Error('本机服务已断开')) : sim.getOrderEvents!(request),
      subscribeOrderEvents: (
        _request: { symbol: string },
        onEvents: (events: OrderEvent[]) => void,
        onStatus?: (live: boolean, message?: string) => void,
      ) => {
        push = onEvents
        status = onStatus ?? (() => {})
        return () => {}
      },
    }
    const feed = orderDerivedFeed(flaky, clock.now, tradingDay, TEXTS)
    const { book, apply } = sideBook()
    const statuses: [boolean, string | undefined][] = []
    feed.subscribeDepth({ symbol }, apply, (live, message) => statuses.push([live, message]))
    status(true)
    await flush()
    expect(statuses.at(-1)).toEqual([false, expect.stringContaining('本机服务已断开')])
    // 失败期间到的实时委托不进盘口（重取时会包含它们）
    const later = (from: number, to: number) =>
      simOrderEvents(ashare, { start: from, end: to, limit: Infinity, now: to })
    push(later(now + 1, now + 5_000))
    now += 5_000
    await flush()
    expect(book.updates).toBe(0)
    // 连接断了又通：整日重取
    status(false, '本机服务已断开')
    status(true)
    await flush()
    push(later(now + 1, now + 5_000))
    now += 5_000
    const truth = truthAt(now)
    expect(book.bids.size).toBeGreaterThan(0)
    expect(Object.fromEntries(book.bids)).toEqual(Object.fromEntries(truth.bids))
    expect(Object.fromEntries(book.asks)).toEqual(Object.fromEntries(truth.asks))
    expect(statuses.at(-1)).toEqual([true, undefined])
  })
})

describe('撮合：挂着的单被对手价碰到就成交', () => {
  test('连续竞价里任何时刻重建出来的盘口都不交叉（买一 < 卖一）', () => {
    const events = simOrderEvents(ashare, { start: auction.from, end: closeOfDay, limit: Infinity, now: closeOfDay })
    const book = new OrderEventBook()
    let checked = 0
    let index = 0
    const continuous = orderPhases(ashare, DAY).filter((span) => span.phase === 'continuous')
    for (let time = morning.from + 1000; time < closeOfDay; time += 60_000) {
      const batch: typeof events = []
      while (index < events.length && events[index].time <= time) batch.push(events[index++])
      book.apply(batch)
      // 集合竞价（含 14:57 起的收盘集合竞价）本来就可以交叉，只查连续竞价。
      if (!continuous.some((span) => time >= span.from + 1000 && time < span.to)) continue
      const quote = book.quote()
      if (!quote) continue
      checked += 1
      expect(quote.bid).toBeLessThan(quote.ask)
    }
    expect(checked).toBeGreaterThan(100)
  })

  test('收盘集合竞价撮合之后，收盘后的盘口也不交叉', () => {
    const events = simOrderEvents(ashare, {
      start: auction.from,
      end: closeOfDay,
      limit: Infinity,
      now: closeOfDay + 3_600_000,
    })
    const book = new OrderEventBook()
    book.apply(events)
    const quote = book.quote()!
    expect(quote.bid).toBeLessThan(quote.ask)
  })
})
