// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthUpdate, OrderEvent, Trade } from '@katanaview/chart/datafeed'

// 行情只调整外部流动性，账户委托由场所确认后才能减量。
export type RestingLimit = { id: string; side: Side; price: number; qty: number; seq: number }
// 增量增加时挂到队尾，减少时从队尾撤；逐笔成交从队首吃，下一次深度更新校准余量。
type Lot = { id: string; left: number; own?: RestingLimit }
type Side = 'buy' | 'sell'
export class SimOrderQueue {
  private seq = 0
  private readonly mine = new Map<string, Lot>()
  private readonly levels = { buy: new Map<number, Lot[]>(), sell: new Map<number, Lot[]>() }
  private readonly targets = { buy: new Map<number, number>(), sell: new Map<number, number>() }
  private readonly touched = { buy: new Set<number>(), sell: new Set<number>() }
  private events: OrderEvent[] = []

  private add(side: Side, price: number, amount: number, time: number, queue: Lot[], own?: RestingLimit) {
    const seq = ++this.seq
    const id = own ? 'P:' + own.id : 'S' + seq
    const lot = { id, left: amount, own }
    queue.push(lot)
    if (own) this.mine.set(own.id, lot)
    this.events.push({ kind: 'add', time, seq, id, orderId: id, side, price, amount })
  }

  depth(update: DepthUpdate) {
    this.events = []
    for (const side of ['buy', 'sell'] as const) {
      const levels = this.levels[side],
        targets = this.targets[side],
        touched = this.touched[side]
      if (update.snapshot) {
        this.mine.clear()
        levels.clear()
        targets.clear()
        touched.clear()
      }
      for (const { price, amount } of side === 'buy' ? update.bids : update.asks) {
        if (amount > 0) targets.set(price, amount)
        else targets.delete(price)
        touched.add(price)
      }
      for (const price of touched) {
        const queue = levels.get(price) ?? []
        const target = targets.get(price) ?? 0
        let diff = target - queue.reduce((sum, lot) => sum + (lot.own ? 0 : lot.left), 0)
        if (target > 0 && Math.abs(diff) <= Number.EPSILON * target * 16) continue
        if (diff > 0) {
          // 新价位给出可复现的不同单量；已有价位只追加净增量。
          if (!queue.length) {
            levels.set(price, queue)
            const first = (diff * (2 + (Math.round(price * 10) % 5))) / 10
            this.add(side, price, first, update.time, queue)
            diff -= first
          }
          this.add(side, price, diff, update.time, queue)
        }
        for (let i = queue.length - 1; i >= 0 && (diff < 0 || target === 0); i--) {
          const lot = queue[i]!
          if (lot.own) continue
          const amount = target === 0 ? lot.left : Math.min(lot.left, -diff)
          this.cancel(side, price, lot, amount, update.time)
          diff += amount
          if (lot.left <= 0) queue.splice(i, 1)
        }
        if (!queue.length) levels.delete(price)
      }
      touched.clear()
    }
    return this.events
  }

  private cancel(side: Side, price: number, lot: Lot, amount: number, time: number) {
    const seq = ++this.seq
    this.events.push({ kind: 'cancel', id: 'C' + seq, seq, time, side, price, orderId: lot.id, amount })
    lot.left -= amount
  }

  sync(limits: RestingLimit[], time: number) {
    this.events = []
    const next = new Map(limits.map((order) => [order.id, order]))
    for (const [id, lot] of this.mine) {
      const { side, price, seq } = lot.own!
      const order = next.get(id)
      if (order && order.seq === seq && order.price === price && order.side === side && order.qty <= lot.left + 1e-12) {
        if (order.qty < lot.left - 1e-12) this.cancel(side, price, lot, lot.left - order.qty, time)
        // 与订阅端一样按事件扣减，避免重新赋浮点值留下残量。
        next.delete(id)
        continue
      }
      this.cancel(side, price, lot, lot.left, time)
      const level = this.levels[side].get(price)!
      level.splice(level.indexOf(lot), 1)
      if (!level.length) this.levels[side].delete(price)
      this.mine.delete(id)
    }
    for (const order of [...next.values()].sort((a, b) => a.seq - b.seq)) {
      const { side, price, qty } = order
      const level = this.levels[side].get(price) ?? []
      this.levels[side].set(price, level)
      this.add(side, price, qty, time, level, order)
    }
    return this.events
  }

  best(side: Side) {
    let best: number | null = null
    for (const [price, queue] of this.levels[side]) {
      if (!queue.length || queue[0]!.own) continue
      if (best === null || (side === 'buy' ? price > best : price < best)) best = price
    }
    return best
  }

  get working() {
    return this.mine.size > 0
  }

  update(time: number, events?: OrderEvent[]): DepthUpdate {
    const changed = { buy: new Set<number>(), sell: new Set<number>() }
    if (events)
      for (const event of events) {
        if (event.kind === 'trade') changed[event.side === 'buy' ? 'sell' : 'buy'].add(event.price)
        else changed[event.side].add(event.price)
      }
    const orderEvents = events ?? []
    const levels = (side: Side) =>
      Array.from(events ? changed[side] : this.levels[side].keys(), (price) => {
        let amount = 0
        for (const lot of this.levels[side].get(price) ?? []) {
          amount += lot.left
          if (!events) {
            const seq = ++this.seq
            orderEvents.push({ kind: 'add', seq, time, id: 'A' + seq, orderId: lot.id, side, price, amount: lot.left })
          }
        }
        return { price, amount }
      })
    return { time, snapshot: !events, bids: levels('buy'), asks: levels('sell'), orderEvents }
  }

  // 主动单吃对手盘；同档按在簿量向网关申请一次，再把实成量从队首逐笔扣除。
  sweep(side: Side, limit: number | null, qty: number, time: number, fill: (price: number, amount: number) => number) {
    this.events = []
    const resting = side === 'buy' ? 'sell' : 'buy'
    const levels = this.levels[resting]
    const prices = [...levels.keys()].sort((a, b) => (side === 'buy' ? a - b : b - a))
    for (const price of prices) {
      if (qty <= 0 || (limit !== null && (side === 'buy' ? price > limit : price < limit))) break
      const queue = levels.get(price)!
      let available = 0
      for (const lot of queue) {
        if (lot.own) break
        available += lot.left
      }
      if (!available) break
      const offer = Math.min(qty, available)
      let amount = fill(price, offer)
      if (!(amount > 0)) break
      qty = Number((qty - amount).toPrecision(14))
      this.touched[resting].add(price)
      while (amount > 0 && queue.length && !queue[0]!.own) {
        const lot = queue[0]!
        const used = Math.min(amount, lot.left)
        this.hit(lot, side, price, time, used)
        amount -= used
        if (lot.left <= 0) queue.shift()
      }
      if (!queue.length) levels.delete(price)
      if (queue.some((lot) => lot.own)) break
    }
    return this.events
  }

  private hit(lot: Lot, side: Side, price: number, time: number, amount: number) {
    const seq = ++this.seq
    this.events.push({
      kind: 'trade',
      id: 'T' + seq,
      seq,
      time,
      side,
      price,
      amount,
      ...(side === 'sell' ? { buyOrderId: lot.id } : { sellOrderId: lot.id }),
    })
    lot.left -= amount
  }

  trades(prints: readonly Trade[], fill?: (id: string, qty: number) => number) {
    this.events = []
    for (const { side, price, time, amount } of prints) {
      if ((side !== 'buy' && side !== 'sell') || !(amount > 0)) continue
      const resting = side === 'buy' ? 'sell' : 'buy'
      const levels = this.levels[resting]
      // 主动单的成交价是扫档边界。同价按数组先后，账户之间不争抢成交量。
      const prices = fill
        ? [...levels.keys()]
            .filter((p) => (side === 'buy' ? p < price : p > price))
            .sort((a, b) => (side === 'buy' ? a - b : b - a))
        : []
      prices.push(price)
      let remaining = amount
      for (const at of prices) {
        const queue = levels.get(at) ?? []
        this.touched[resting].add(at)
        while (remaining > 0) {
          if (!queue.length) {
            if (at !== price) break
            this.add(resting, at, remaining, time, queue)
          }
          const lot = queue[0]!
          const offer = Math.min(remaining, lot.left)
          const traded = lot.own ? (fill?.(lot.own.id, Number(offer.toPrecision(14))) ?? 0) : offer
          const used = lot.own && Math.abs(traded - lot.left) < 1e-12 ? lot.left : traded
          if (!(used > 0)) return this.events
          this.hit(lot, side, at, time, used)
          remaining = fill ? Number((remaining - used).toPrecision(14)) : remaining - used
          if (lot.left <= 0) {
            queue.shift()
            if (lot.own) this.mine.delete(lot.own.id)
          }
          if (used < offer && lot.left > 0) return this.events
        }
        if (!queue.length) levels.delete(at)
        if (remaining <= 0) break
      }
    }
    return this.events
  }
}
