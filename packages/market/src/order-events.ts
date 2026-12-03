// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthUpdate, OrderEvent, Quote, Trade } from '@katanaview/chart/datafeed'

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
        if (!this.take(event.orderId, event.amount, changed)) this.shift(event.side, event.price, -event.amount, changed)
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
      depth: any && this.lastTime !== null ? { time: this.lastTime, snapshot: false, bids: levels('buy'), asks: levels('sell') } : null,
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
