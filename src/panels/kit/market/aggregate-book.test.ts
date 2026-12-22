// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type DepthUpdate, type Trade } from '@katanaview/chart'
import { loadSimDirectory } from '@katanaview/market/sim'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { describe, expect, it, vi } from 'vite-plus/test'
import { simWire } from '../../../connections/service/test-service'
import { aggregateBook, comparableBooks } from './aggregate-book'

const now = () => Date.UTC(2026, 10, 1, 3)
const venues = [
  { source: 'first', symbol: 'SIM1USDT-PERP.SIM' },
  { source: 'second', symbol: 'SIM2USDT-PERP.SIM' },
]
const wireFeed = () => {
  const { info, link } = simWire({ now, every: () => () => {} })
  return createRemoteSource(link, info).feed!
}

describe('聚合盘口', () => {
  it('校验底币、报价币、产品、数量口径、价阶、时效与场所', () => {
    const main = {
      ...loadSimDirectory({ now }).instruments[0]!,
      venue: 'BINANCE',
      tickSize: 0.1,
      product: 'perp' as const,
    }
    const other = { ...main, venue: 'OKX' }
    expect(comparableBooks(main, other)).toBe(true)
    expect(comparableBooks(main, { ...other, tickSize: 0.3 })).toBe(true)
    for (const change of [
      { venue: main.venue },
      { venue: 'SIM' },
      { product: 'spot' as const },
      { base: 'OTHER' },
      { quote: 'OTHER' },
      { unitOfMeasure: 'USD' },
      { tickSize: 0.01 },
      { delaySeconds: 15 },
    ])
      expect(comparableBooks(main, { ...other, ...change })).toBe(false)
  })

  it('缺源或重复品种不得退成单所，聚合不暴露单所历史', () => {
    const source = wireFeed()
    expect(aggregateBook(venues, (id) => (id === 'first' ? source : null))).toBeNull()
    expect(aggregateBook([venues[0]!, venues[0]!], () => source)).toBeNull()
    const feed = aggregateBook(venues, () => source)!
    expect(feed.getDepthHistory).toBeUndefined()
    expect(feed.getTrades).toBeUndefined()
  })

  it('两路独立线协议订阅没有先报已连也能收到合并整本', async () => {
    const first = wireFeed()
    const second = wireFeed()
    const feed = aggregateBook(venues, (id) => (id === 'first' ? first : second))!
    const book = new OrderBook()
    const stop = feed.subscribeDepth!({ symbol: venues[0]!.symbol }, (update) => book.apply(update))
    try {
      await vi.waitFor(() => expect(book.bestBid()).not.toBeNull())
      expect(book.bestAsk()).not.toBeNull()
    } finally {
      stop()
    }
  })

  it('整本齐全才发，增量重算同价量，替换整本删除旧价，断线后等新整本再恢复', () => {
    const source = wireFeed()
    // 用真实线协议订阅入口，固定测试中的各场所回报次序。
    const depth = vi.spyOn(source, 'subscribeDepth')
    const trades = vi.spyOn(source, 'subscribeTrades')
    const feed = aggregateBook(venues, () => source)!
    const book = new OrderBook()
    const received: Trade[] = []
    const status: boolean[] = []
    const unsubscribe = feed.subscribeDepth!(
      { symbol: venues[0]!.symbol },
      (update) => book.apply(update),
      (live) => status.push(live),
    )
    const stop = feed.subscribeTrades!({ symbol: venues[0]!.symbol }, (batch) => received.push(...batch))
    const a = depth.mock.calls[0]!
    const b = depth.mock.calls[1]!
    const update = (amount: number, snapshot = true, price = 90): DepthUpdate => ({
      snapshot,
      time: now(),
      bids: [{ price, amount }],
      asks: [],
    })
    a[1](update(2))
    b[1](update(3, false))
    expect(book.time).toBeNull()
    b[1](update(3))
    expect(book.bids.get(90)).toBe(5)
    a[1](update(1, false))
    expect(book.bids.get(90)).toBe(4)
    b[1](update(0, false))
    expect(book.bids.get(90)).toBe(1)
    a[1](update(6, true, 91))
    expect(book.bids.has(90)).toBe(false)
    expect(book.bestBid()).toBe(91)
    const deal: Trade = { time: now(), id: '42', side: 'buy', price: 90, amount: 1 }
    for (const call of trades.mock.calls) call[1]([deal])
    expect(new Set(received.map((trade) => trade.id)).size).toBe(2)
    trades.mock.calls[0]![2]?.(false)
    trades.mock.calls[1]![1]([deal])
    expect(received).toHaveLength(2)
    expect(book.bestBid()).toBe(91)
    trades.mock.calls[0]![1]([deal])
    expect(received).toHaveLength(3)
    b[2]?.(false)
    expect(book.bestBid()).toBeNull()
    b[2]?.(true)
    b[1](update(1, false))
    expect(book.bestBid()).toBeNull()
    b[1](update(8))
    expect(book.bids.get(90)).toBe(8)
    expect(status).toEqual([true, false, true])
    stop()
    unsubscribe()
    a[1](update(12))
    expect(book.bids.get(90)).toBe(8)
  })
})
