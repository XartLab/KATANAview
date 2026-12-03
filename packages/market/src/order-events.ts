// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Datafeed,
  DepthLevel,
  DepthSnapshot,
  DepthUpdate,
  OrderEvent,
  Quote,
  Trade,
} from '@katanaview/chart/datafeed'

// 从逐笔委托重建盘口（KATANAview #2637）：按委托号记每笔的剩余量，按价位汇总。加单加量，撤单、成交减量，归零即删。
// 输出数据源接口现成的形状：盘口增量（DepthUpdate，绝对量，0 删价位）与成交（Trade，带成交前后的买一卖一），
// 热力图、盘口梯原样能用。自写，照沪深逐笔委托 / 成交的字段语义：成交带买卖双方委托号，市价或已不在簿上的一方为空。

type Resting = { side: 'buy' | 'sell'; price: number; remaining: number }

export type OrderBookStep = { depth: DepthUpdate | null; trades: Trade[] }

export class OrderEventBook {
  readonly bids = new Map<number, number>()
  readonly asks = new Map<number, number>()
  private readonly orders = new Map<string, Resting>()
  private lastSeq = -Infinity
  private lastTime: number | null = null

  /** 这些事件之后的盘口变化与成交；seq 不大于已处理过的直接跳过（先拉历史再订阅，接缝处不重算）。 */
  apply(events: readonly OrderEvent[]): OrderBookStep {
    const changed = { buy: new Set<number>(), sell: new Set<number>() }
    const trades: Trade[] = []
    for (const event of events) {
      if (event.seq <= this.lastSeq) continue
      this.lastSeq = event.seq
      this.lastTime = event.time
      if (event.kind === 'add') {
        this.orders.set(event.orderId, { side: event.side, price: event.price, remaining: event.amount })
        this.shift(event.side, event.price, event.amount, changed)
      } else if (event.kind === 'cancel') {
        if (!this.take(event.orderId, event.amount, changed))
          this.shift(event.side, event.price, -event.amount, changed)
      } else {
        const before = this.quote()
        if (event.buyOrderId) this.take(event.buyOrderId, event.amount, changed)
        if (event.sellOrderId) this.take(event.sellOrderId, event.amount, changed)
        const after = this.quote()
        trades.push({
          id: event.id,
          time: event.time,
          price: event.price,
          amount: event.amount,
          side: event.side,
          ...(before ? { before } : {}),
          ...(after ? { after } : {}),
        })
      }
    }
    const levels = (side: 'buy' | 'sell'): DepthLevel[] => {
      const book = side === 'buy' ? this.bids : this.asks
      return [...changed[side]].map((price) => ({ price, amount: book.get(price) ?? 0 }))
    }
    const any = changed.buy.size + changed.sell.size > 0
    return {
      depth:
        any && this.lastTime !== null
          ? { time: this.lastTime, snapshot: false, bids: levels('buy'), asks: levels('sell') }
          : null,
      trades,
    }
  }

  /** 现在的整本（盘口订阅的第一次推送用）；还没处理过事件是 null。 */
  snapshot(): DepthUpdate | null {
    if (this.lastTime === null) return null
    const side = (book: Map<number, number>) => [...book].map(([price, amount]) => ({ price, amount }))
    return { time: this.lastTime, snapshot: true, bids: side(this.bids), asks: side(this.asks) }
  }

  /** 某笔委托还挂着的量；不在簿上（成交完、撤完、没见过）是 0。 */
  remaining(orderId: string): number {
    return this.orders.get(orderId)?.remaining ?? 0
  }

  /** 买一卖一；任一侧空着就是 null（成交前后给不了就不填，不猜）。 */
  quote(): Quote | null {
    let bid = -Infinity
    for (const price of this.bids.keys()) if (price > bid) bid = price
    let ask = Infinity
    for (const price of this.asks.keys()) if (price < ask) ask = price
    if (!Number.isFinite(bid) || !Number.isFinite(ask)) return null
    return { bid, bidSize: this.bids.get(bid)!, ask, askSize: this.asks.get(ask)! }
  }

  /** 从某笔委托减量；委托不在簿上返回 null（调用方按事件自带的价位减）。 */
  private take(orderId: string, amount: number, changed: Record<'buy' | 'sell', Set<number>>): true | null {
    const order = this.orders.get(orderId)
    if (!order) return null
    const used = Math.min(amount, order.remaining)
    order.remaining -= used
    if (order.remaining <= 0) this.orders.delete(orderId)
    this.shift(order.side, order.price, -used, changed)
    return true
  }

  private shift(side: 'buy' | 'sell', price: number, delta: number, changed: Record<'buy' | 'sell', Set<number>>) {
    const book = side === 'buy' ? this.bids : this.asks
    const next = (book.get(price) ?? 0) + delta
    if (next > 0) book.set(price, next)
    else book.delete(price)
    changed[side].add(price)
  }
}

/** 相邻两条事件隔这么久就当换了交易日：A 股委托不跨日，前一天的挂单不能留在今天的盘口里。依据: 推导（沪深两个交易日之间至少隔 15:00→次日 9:15 约 18 小时）。 */
const NEW_DAY_GAP_MS = 6 * 3_600_000
/** 重建盘口要从当天第一条委托起：往前取这么久，够盖住一整个交易日（9:15–15:00）。依据: 推导（一个交易日不到 6 小时，取 18 小时留余量又不跨进前一日的盘中）。 */
const BOOK_LOOKBACK_MS = 18 * 3_600_000

type OrderFeed = Required<Pick<Datafeed, 'getOrderEvents' | 'subscribeOrderEvents'>>
export type OrderDerivedFeed = Required<
  Pick<Datafeed, 'subscribeDepth' | 'subscribeTrades' | 'getTrades' | 'getDepthHistory'>
>

/** 按事件推进一本盘口，跨日就换一本新的。 */
function replay(book: { current: OrderEventBook; last: number | null }, events: readonly OrderEvent[]): OrderBookStep {
  const depth: OrderBookStep[] = []
  let start = 0
  for (let i = 0; i <= events.length; i += 1) {
    const event = events[i]
    if (event && book.last !== null && event.time - book.last > NEW_DAY_GAP_MS) {
      depth.push(book.current.apply(events.slice(start, i)))
      book.current = new OrderEventBook()
      depth.push({ depth: { time: event.time, snapshot: true, bids: [], asks: [] }, trades: [] })
      start = i
    }
    if (event) book.last = event.time
  }
  depth.push(book.current.apply(events.slice(start)))
  const trades = depth.flatMap((step) => step.trades)
  const updates = depth.map((step) => step.depth).filter((update): update is DepthUpdate => update !== null)
  if (updates.length === 0) return { depth: null, trades }
  // 合成一条：有整本就从最后一次整本起，之后的增量按价位取最新的。
  const lastSnapshot = updates.findLastIndex((update) => update.snapshot)
  const tail = updates.slice(Math.max(0, lastSnapshot))
  const merge = (side: 'bids' | 'asks') => [
    ...new Map(tail.flatMap((u) => u[side].map((l) => [l.price, l] as const))).values(),
  ]
  return {
    depth: { time: tail.at(-1)!.time, snapshot: lastSnapshot >= 0, bids: merge('bids'), asks: merge('asks') },
    trades,
  }
}

const bucket = (price: number, group: number, side: 'bid' | 'ask') => {
  const units = price / group
  const edge = side === 'bid' ? Math.floor(units + 1e-9) : Math.ceil(units - 1e-9)
  return Math.round(edge * group * 1e8) / 1e8
}

function snapshotOf(book: OrderEventBook, time: number, group: number | undefined, depth: number): DepthSnapshot {
  const side = (levels: ReadonlyMap<number, number>, key: 'bid' | 'ask') => {
    const merged = new Map<number, number>()
    for (const [price, amount] of levels) {
      const at = group ? bucket(price, group, key) : price
      merged.set(at, (merged.get(at) ?? 0) + amount)
    }
    const sorted = [...merged].sort((a, b) => (key === 'bid' ? b[0] - a[0] : a[0] - b[0]))
    return sorted.slice(0, depth).map(([price, amount]) => ({ price, amount }))
  }
  return { time, bids: side(book.bids, 'bid'), asks: side(book.asks, 'ask') }
}

/**
 * 只有逐笔委托的数据源，换成热力图、盘口梯认的盘口与成交（#2637，「一份数据多处用」）：盘口从当天第一条委托起重建，
 * 先订再拉、按 seq 去重；成交来自委托事件里的成交，带成交前后的买一卖一。now 是这个数据源的时钟（回放时不是墙钟）。
 */
export function orderDerivedFeed(feed: OrderFeed, now: () => number): OrderDerivedFeed {
  const load = (symbol: string, start: number, end: number, signal: AbortSignal) =>
    feed.getOrderEvents({ symbol, start, end, limit: Infinity, signal })

  return {
    subscribeDepth({ symbol }, onDepth, onStatus) {
      const state = { current: new OrderEventBook(), last: null as number | null }
      let backlog: OrderEvent[] | null = []
      const abort = new AbortController()
      const stop = feed.subscribeOrderEvents(
        { symbol },
        (events) => {
          if (backlog) backlog.push(...events)
          else {
            const step = replay(state, events)
            if (step.depth) onDepth(step.depth)
          }
        },
        onStatus,
      )
      const at = now()
      load(symbol, at - BOOK_LOOKBACK_MS, at, abort.signal).then(
        (history) => {
          if (abort.signal.aborted) return
          replay(state, [...history, ...(backlog ?? [])])
          backlog = null
          onDepth(state.current.snapshot() ?? { time: at, snapshot: true, bids: [], asks: [] })
        },
        (error: unknown) => {
          if (!abort.signal.aborted) onStatus?.(false, error instanceof Error ? error.message : String(error))
        },
      )
      return () => {
        abort.abort()
        stop()
      }
    },
    subscribeTrades({ symbol }, onTrades, onStatus) {
      // 成交前后的买一卖一要盘口：跟盘口一样从当天起重建，只往外推成交。
      const state = { current: new OrderEventBook(), last: null as number | null }
      let backlog: OrderEvent[] | null = []
      const abort = new AbortController()
      const stop = feed.subscribeOrderEvents(
        { symbol },
        (events) => {
          if (backlog) backlog.push(...events)
          else {
            const { trades } = replay(state, events)
            if (trades.length) onTrades(trades)
          }
        },
        onStatus,
      )
      const at = now()
      load(symbol, at - BOOK_LOOKBACK_MS, at, abort.signal).then(
        (history) => {
          if (abort.signal.aborted) return
          replay(state, history)
          const queued = backlog ?? []
          backlog = null
          const { trades } = replay(state, queued)
          if (trades.length) onTrades(trades)
        },
        () => {},
      )
      return () => {
        abort.abort()
        stop()
      }
    },
    async getTrades({ symbol, start, end, limit, signal }) {
      const upper = Math.min(end ?? now(), now())
      const from = start ?? upper - BOOK_LOOKBACK_MS
      const events = await load(symbol, from - BOOK_LOOKBACK_MS, upper, signal)
      const trades = replay({ current: new OrderEventBook(), last: null }, events).trades.filter(
        (trade) => trade.time >= from && trade.time <= upper,
      )
      return trades.length > limit ? trades.slice(trades.length - limit) : trades
    },
    async getDepthHistory({ symbol, start, end, step, group, depth = 50, signal }) {
      if (!(step > 0)) throw new Error(`采样间隔要大于 0：${step}`)
      const upper = Math.min(end, now())
      const events = await load(symbol, start - BOOK_LOOKBACK_MS, upper, signal)
      const state = { current: new OrderEventBook(), last: null as number | null }
      const out: DepthSnapshot[] = []
      let next = 0
      for (let time = start; time <= upper; time += step) {
        let to = next
        while (to < events.length && events[to].time <= time) to += 1
        replay(state, events.slice(next, to))
        next = to
        out.push(snapshotOf(state.current, time, group, depth))
      }
      return out
    },
  }
}
