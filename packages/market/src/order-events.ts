// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Datafeed,
  DepthLevel,
  DepthSnapshot,
  DepthUpdate,
  FeedStatusListener,
  OrderEvent,
  Quote,
  Trade,
} from '@katanaview/chart/datafeed'
import { tradingDayOpen, type TradingDayClock } from './rules'

// 从逐笔委托重建盘口（KATANAview #2637）：按委托号记每笔的剩余量，按价位汇总。加单加量，撤单、成交减量，归零即删。
// 输出数据源接口现成的形状：盘口增量（DepthUpdate，绝对量，0 删价位）与成交（Trade，带成交前后的买一卖一），
// 热力图、盘口梯原样能用。自写，照沪深逐笔委托 / 成交的字段语义：成交带买卖双方委托号，市价或已不在簿上的一方为空。

type Resting = { side: 'buy' | 'sell'; price: number; remaining: number }

export type OrderBookStep = { depth: DepthUpdate | null; trades: Trade[] }

export class OrderEventBook {
  readonly bids = new Map<number, number>()
  readonly asks = new Map<number, number>()
  private readonly orders = new Map<string, Resting>()
  // 最后一笔离场时明确删除该侧价位，避免小数加减后的尾差留下错误买一或卖一。
  private readonly counts = { buy: new Map<number, number>(), sell: new Map<number, number>() }
  /** Map 的插入顺序就是委托到达顺序；只复制仍有余量的委托，不暴露可写引用。 */
  restingOrders() {
    return Array.from(this.orders, ([id, order]) => ({ id, ...order }))
  }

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
        const counts = this.counts[event.side]
        counts.set(event.price, (counts.get(event.price) ?? 0) + 1)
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
    if (order.remaining <= 0) {
      this.orders.delete(orderId)
      const counts = this.counts[order.side]
      const count = counts.get(order.price) ?? 0
      if (count <= 1) counts.delete(order.price)
      else counts.set(order.price, count - 1)
    }
    this.shift(order.side, order.price, -used, changed)
    return true
  }

  private shift(side: 'buy' | 'sell', price: number, delta: number, changed: Record<'buy' | 'sell', Set<number>>) {
    const book = side === 'buy' ? this.bids : this.asks
    const next = (book.get(price) ?? 0) + delta
    if (next > 0 && this.counts[side].has(price)) book.set(price, next)
    else book.delete(price)
    changed[side].add(price)
  }
}

type OrderFeed = Required<Pick<Datafeed, 'getOrderEvents' | 'subscribeOrderEvents'>>
export type OrderDerivedFeed = Required<
  Pick<Datafeed, 'subscribeDepth' | 'subscribeTrades' | 'getTrades' | 'getDepthHistory'>
>

/** 盘口重建不了、正在重建时给用户看的话（调用方翻译好交进来：画图 Worker 里没有翻译）。failed 里的 {error} 换成出错原因。 */
export type OrderBookTexts = { loading: string; gap: string; failed: string; noDay: string }

/** 事件落在哪个交易日（开盘时刻）。事件按时间来，同一分钟的问一次就够。 */
function dayOpener(day: TradingDayClock): (time: number) => number {
  let minute = NaN
  let open = NaN
  return (time) => {
    const at = Math.floor(time / 60_000)
    if (at !== minute) {
      minute = at
      open = tradingDayOpen(day, time)
    }
    return open
  }
}

type Replay = { current: OrderEventBook; day: number | null }

/** 按事件推进一本盘口，进了下一个交易日就换一本新的：A 股委托不跨日，前一天的挂单不能留在今天的盘口里。 */
function replay(book: Replay, events: readonly OrderEvent[], openOf: (time: number) => number): OrderBookStep {
  const depth: OrderBookStep[] = []
  let start = 0
  for (let i = 0; i < events.length; i += 1) {
    const event = events[i]
    const day = openOf(event.time)
    if (book.day !== null && day !== book.day) {
      depth.push(book.current.apply(events.slice(start, i)))
      book.current = new OrderEventBook()
      depth.push({ depth: { time: event.time, snapshot: true, bids: [], asks: [] }, trades: [] })
      start = i
    }
    book.day = day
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

type BookHandlers = {
  /** 重建完：整本在 book.current 里；history 是开盘到现在的重放结果，queued 是重建期间到的实时事件。rebuild 为真是缺口后的重建。 */
  built(book: Replay, history: OrderBookStep, queued: OrderBookStep, rebuild: boolean): void
  /** 重建好之后的实时一批。 */
  step(step: OrderBookStep, book: OrderEventBook): void
  /** 缺口后开始重建：旧盘口作废。 */
  cleared(): void
  status?: FeedStatusListener
}

/**
 * 一条从交易日开盘重建、再跟着实时推进的盘口（#2637、#2638）。逐笔委托是有状态的增量，少一段就错到收盘，所以：
 * - 起点按交易日：从 tradingDayOpen（最近一个已开盘交易日的开盘）重放到现在，休市时就是上一个完整交易日，不固定回看几小时。
 * - 先订再拉：重建期间到的实时事件排着，历史回来按 seq 接上。
 * - 历史没取到：清空排队、报不可用；连接恢复（状态由断变通）时整日重取。失败期间到的事件丢掉，重取时会包含它们。
 * - 续传有缺口（数据源叫重来，或这次订阅还没收到过事件就断线重连，线路没有续传点）：作废旧盘口，整日重取重建。
 * 只有重建好、上游也连着时报 live；其余时候报 live=false 并说原因，不把残缺的盘口显示成已连接。
 */
export function bookStream(
  feed: OrderFeed,
  symbol: string,
  now: () => number,
  day: TradingDayClock | null,
  texts: OrderBookTexts,
  handlers: BookHandlers,
): () => void {
  let phase: 'loading' | 'ready' | 'failed' = 'loading'
  let reason: string | undefined = texts.loading
  let backlog: OrderEvent[] = []
  let upstream: { live: boolean; message?: string } | null = null
  let received = false
  let built = false
  let loading: AbortController | null = null
  const openOf = day ? dayOpener(day) : null
  let book: Replay = { current: new OrderEventBook(), day: null }

  const report = () => {
    const live = phase === 'ready' && upstream?.live === true
    handlers.status?.(live, phase === 'ready' ? upstream?.message : reason)
  }
  const build = (why: string) => {
    loading?.abort()
    backlog = []
    if (!openOf) {
      phase = 'failed'
      reason = texts.noDay
      report()
      return
    }
    if (built) handlers.cleared()
    phase = 'loading'
    reason = why
    report()
    const controller = new AbortController()
    loading = controller
    const at = now()
    const open = openOf(at)
    feed.getOrderEvents({ symbol, start: open, end: at, limit: Infinity, signal: controller.signal }).then(
      (history) => {
        if (controller.signal.aborted) return
        book = { current: new OrderEventBook(), day: open }
        const past = replay(book, history, openOf)
        const queued = replay(book, backlog, openOf)
        backlog = []
        phase = 'ready'
        reason = undefined
        const rebuild = built
        built = true
        handlers.built(book, past, queued, rebuild)
        report()
      },
      (error: unknown) => {
        if (controller.signal.aborted) return
        backlog = []
        phase = 'failed'
        reason = texts.failed.replace('{error}', error instanceof Error ? error.message : String(error))
        report()
      },
    )
  }

  const stop = feed.subscribeOrderEvents(
    { symbol },
    (events) => {
      received = true
      if (phase === 'loading') backlog.push(...events)
      else if (phase === 'ready' && openOf) handlers.step(replay(book, events, openOf), book.current)
    },
    (live, message) => {
      const recovered = live && upstream !== null && !upstream.live
      upstream = { live, message }
      if (recovered && (phase === 'failed' || !received)) build(texts.loading)
      else report()
    },
    () => build(texts.gap),
  )
  build(texts.loading)
  return () => {
    loading?.abort()
    stop()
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
 * 只有逐笔委托的数据源，换成热力图、盘口梯认的盘口与成交（#2637，「一份数据多处用」）：盘口从交易日开盘起重建（见 bookStream），
 * 成交来自委托事件里的成交，带成交前后的买一卖一。now 是这个数据源的时钟（回放时不是墙钟）；day 是品种的交易日起点，
 * 不知道（null）就不重建，报不可用。
 */
export function orderDerivedFeed(
  feed: OrderFeed,
  now: () => number,
  day: TradingDayClock | null,
  texts: OrderBookTexts,
): OrderDerivedFeed {
  const opener = () => {
    if (!day) throw new Error(texts.noDay)
    return dayOpener(day)
  }
  const load = (symbol: string, start: number, end: number, signal: AbortSignal) =>
    feed.getOrderEvents({ symbol, start, end, limit: Infinity, signal })

  return {
    subscribeDepth({ symbol }, onDepth, onStatus) {
      return bookStream(feed, symbol, now, day, texts, {
        built: (book) => onDepth(book.current.snapshot() ?? { time: now(), snapshot: true, bids: [], asks: [] }),
        step: (step) => step.depth && onDepth(step.depth),
        cleared: () => onDepth({ time: now(), snapshot: true, bids: [], asks: [] }),
        status: onStatus,
      })
    },
    subscribeTrades({ symbol }, onTrades, onStatus) {
      // 成交前后的买一卖一要盘口：跟盘口一样从开盘起重建，只往外推成交。缺口重建后把缺的那段成交补上（消费方按 id 去重）。
      let sent = -Infinity
      const push = (trades: readonly Trade[]) => {
        const fresh = trades.filter((trade) => trade.time >= sent)
        if (fresh.length === 0) return
        sent = fresh.at(-1)!.time
        onTrades(fresh)
      }
      return bookStream(feed, symbol, now, day, texts, {
        built: (_book, history, queued, rebuild) =>
          push(rebuild ? [...history.trades, ...queued.trades] : queued.trades),
        step: (step) => push(step.trades),
        cleared: () => {},
        status: onStatus,
      })
    },
    async getTrades({ symbol, start, end, limit, signal }) {
      const openOf = opener()
      const upper = Math.min(end ?? now(), now())
      const from = start ?? openOf(upper)
      const events = await load(symbol, openOf(from), upper, signal)
      const trades = replay({ current: new OrderEventBook(), day: null }, events, openOf).trades.filter(
        (trade) => trade.time >= from && trade.time <= upper,
      )
      return trades.length > limit ? trades.slice(trades.length - limit) : trades
    },
    async getDepthHistory({ symbol, start, end, step, group, depth = 50, signal }) {
      if (!(step > 0)) throw new Error(`采样间隔要大于 0：${step}`)
      const openOf = opener()
      const upper = Math.min(end, now())
      const events = await load(symbol, openOf(start), upper, signal)
      const state: Replay = { current: new OrderEventBook(), day: openOf(start) }
      const out: DepthSnapshot[] = []
      let next = 0
      for (let time = start; time <= upper; time += step) {
        let to = next
        while (to < events.length && events[to].time <= time) to += 1
        replay(state, events.slice(next, to), openOf)
        next = to
        // 采样点进了下一个交易日、新一天还没有事件：盘口是空的，不是前一天收盘的。
        if (openOf(time) !== state.day) state.current = new OrderEventBook()
        state.day = openOf(time)
        out.push(snapshotOf(state.current, time, group, depth))
      }
      return out
    },
  }
}
