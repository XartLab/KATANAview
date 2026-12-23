// SPDX-License-Identifier: AGPL-3.0-only
import {
  OrderBook,
  type Datafeed,
  type DepthLevel,
  type DepthUpdate,
  type FeedStatusListener,
  type Trade,
} from '@katanaview/chart'
import type { Instrument } from '@katanaview/market/instruments'

export type BookVenue = { source: string; symbol: string }
export type VenueState = 'waiting' | 'connected' | 'live' | 'empty' | 'gap' | 'offline'
export type VenueReport = { symbol: string; kind: 'depth' | 'trades'; state: VenueState; message?: string }
type Input = BookVenue & { feed: Datafeed }
type Listener<T> = { emit: (value: T) => void; status?: FeedStatusListener }

// 只合并加密现货或同标的线性永续。Datafeed 数量以基础币计，合约面值仅用于场所张数换算，
// 不再重复乘。到期日、行权价无法比较的期货/期权，以及有延时或非基础币计量的合约不纳入。
export function comparableBooks(main: Instrument, other: Instrument) {
  const supported = (item: Instrument) =>
    item.category === 'crypto' &&
    (item.product === 'spot' || item.product === 'perp') &&
    item.venue !== 'SIM' &&
    !item.delaySeconds &&
    !!item.base &&
    !!item.quote &&
    (!item.unitOfMeasure || item.unitOfMeasure === item.base) &&
    item.tickSize > 0
  const ratio = other.tickSize / main.tickSize
  return (
    main.venue !== other.venue &&
    main.product === other.product &&
    main.base === other.base &&
    main.quote === other.quote &&
    supported(main) &&
    supported(other) &&
    // 以主场所的价阶绘制，不把小于一跳的报价强行舍入。
    Math.round(ratio) >= 1 &&
    Math.abs(ratio - Math.round(ratio)) <= Number.EPSILON * ratio * 2
  )
}

/** 所有场所收到整本才发布。增量按价位重算各所当前绝对量，整本替换也要发出删除的价位。 */
export function aggregateBook(
  venues: readonly BookVenue[],
  resolve: (id: string) => Datafeed | null,
  report?: (event: VenueReport) => void,
): Datafeed | null {
  const inputs: Input[] = []
  const seen = new Set<string>()
  for (const venue of venues) {
    const feed = resolve(venue.source)
    if (!feed?.subscribeDepth || !feed.subscribeTrades || seen.has(venue.symbol)) return null
    inputs.push({ ...venue, feed })
    seen.add(venue.symbol)
  }
  if (inputs.length < 2) return null
  const depth = new Set<Listener<DepthUpdate>>()
  const trades = new Set<Listener<Trade[]>>()
  let stop: (() => void) | null = null
  let latest: (() => DepthUpdate | null) | null = null

  function start() {
    let active = true
    let live: boolean | null = null
    let tradesReady = true
    const sources = inputs.map((input) => ({
      ...input,
      book: new OrderBook(),
      depth: 'waiting' as VenueState,
      trades: 'waiting' as VenueState,
    }))
    const state = (
      source: (typeof sources)[number],
      kind: VenueReport['kind'],
      value: VenueState,
      message?: string,
    ) => {
      if (source[kind] === value && !message) return
      source[kind] = value
      report?.({ symbol: source.symbol, kind, state: value, message })
      if (kind === 'trades') {
        const ready = sources.every((item) => item.trades !== 'offline')
        if (tradesReady !== ready) {
          tradesReady = ready
          for (const sub of trades) sub.status?.(tradesReady && !!live)
        }
      }
    }
    const stops: (() => void)[] = []
    const time = () => Math.max(...sources.map(({ book }) => book.time ?? 0))
    const levels = (side: 'bids' | 'asks', prices: Set<number>): DepthLevel[] =>
      Array.from(prices, (price) => ({
        price,
        amount: sources.reduce((total, { book }) => total + (book[side].get(price) ?? 0), 0),
      }))
    const full = (side: 'bids' | 'asks') => levels(side, new Set(sources.flatMap(({ book }) => [...book[side].keys()])))
    const snapshot = (): DepthUpdate => ({ snapshot: true, time: time(), bids: full('bids'), asks: full('asks') })
    latest = () => (live ? snapshot() : null)
    const publish = (event: DepthUpdate) => {
      for (const sub of depth) sub.emit(event)
    }
    const sync = (disconnected = false) => {
      const ready = sources.every(({ book }) => book.time !== null)
      if (!ready && live === null && !disconnected) return
      if (ready === live) return
      const clear = live && !ready
      live = ready
      if (clear) publish({ snapshot: true, time: time(), bids: [], asks: [] })
      for (const sub of depth) sub.status?.(live)
      for (const sub of trades) sub.status?.(live && tradesReady)
      if (live) publish(snapshot())
    }
    for (const source of sources) {
      const { symbol, feed } = source
      stops.push(
        feed.subscribeDepth!(
          { symbol },
          (update) => {
            if (!active) return
            const changed = (side: 'bids' | 'asks') => {
              const prices = new Set(update[side].map((level) => level.price))
              if (update.snapshot) for (const price of source.book[side].keys()) prices.add(price)
              return prices
            }
            const bids = changed('bids')
            const asks = changed('asks')
            source.book.apply(update)
            state(
              source,
              'depth',
              source.book.time === null ? 'gap' : source.book.bids.size || source.book.asks.size ? 'live' : 'empty',
            )
            if (!live) sync()
            else publish({ snapshot: false, time: time(), bids: levels('bids', bids), asks: levels('asks', asks) })
          },
          (connected, message) => {
            if (!active) return
            if (connected) {
              if (source.book.time === null) state(source, 'depth', 'connected', message)
              return
            }
            state(source, 'depth', 'offline', message)
            source.book = new OrderBook()
            sync(true)
          },
        ),
      )
      stops.push(
        feed.subscribeTrades!(
          { symbol },
          (batch) => {
            if (!active) return
            if (batch.length) state(source, 'trades', 'live')
            if (!live || !tradesReady) return
            // 不同交易所的成交编号独立，不能互相去重。
            const events = batch.map((trade) => ({ ...trade, id: symbol + '/' + trade.id }))
            for (const sub of trades) sub.emit(events)
          },
          (connected, message) => {
            if (!active) return
            if (!connected || source.trades !== 'live')
              state(source, 'trades', connected ? 'connected' : 'offline', message)
          },
        ),
      )
    }
    return () => {
      active = false
      for (const unsubscribe of stops) unsubscribe()
      latest = null
    }
  }

  const join = <T>(group: Set<Listener<T>>, listener: Listener<T>) => {
    group.add(listener)
    stop ??= start()
    return () => {
      group.delete(listener)
      if (depth.size || trades.size) return
      stop?.()
      stop = null
    }
  }
  return {
    // 盘口聚合没有历史序列。不得回退到主场所的历史 K 线、逐笔或深度。
    getBars: async () => {
      throw new Error('聚合盘口不提供历史 K 线')
    },
    subscribeBars: (_request, _emit, status) => {
      status?.(false)
      return () => {}
    },
    subscribeDepth: (_request, emit, status) => {
      const current = latest?.()
      const unsubscribe = join(depth, { emit, status })
      if (current) {
        status?.(true)
        emit(current)
      }
      return unsubscribe
    },
    subscribeTrades: (_request, emit, status) => join(trades, { emit, status }),
  }
}
