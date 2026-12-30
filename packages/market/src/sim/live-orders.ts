// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthUpdate, OrderEvent, Trade } from '@katanaview/chart/datafeed'

// SIM1 没有交易日开盘快照。从订阅时的深度开始模拟，委托号只在本次订阅内有效。
// 增量增加时挂到队尾，减少时从队尾撤；逐笔成交从队首吃，下一次深度更新校准余量。
type Lot = { id: string; left: number }
type Side = 'buy' | 'sell'
export class SimOrderQueue {
  private seq = 0
  private readonly levels = { buy: new Map<number, Lot[]>(), sell: new Map<number, Lot[]>() }
  private readonly targets = { buy: new Map<number, number>(), sell: new Map<number, number>() }
  private readonly touched = { buy: new Set<number>(), sell: new Set<number>() }
  private events: OrderEvent[] = []

  private add(side: Side, price: number, amount: number, time: number, queue: Lot[]) {
    const seq = ++this.seq
    const id = 'S' + seq
    queue.push({ id, left: amount })
    this.events.push({ kind: 'add', time, seq, id, orderId: id, side, price, amount })
  }

  depth(update: DepthUpdate) {
    this.events = []
    for (const side of ['buy', 'sell'] as const) {
      const levels = this.levels[side],
        targets = this.targets[side],
        touched = this.touched[side]
      if (update.snapshot) {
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
        let diff = target - queue.reduce((sum, lot) => sum + lot.left, 0)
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
        while (queue.length && (diff < 0 || target === 0)) {
          const lot = queue.at(-1)!
          const amount = target === 0 ? lot.left : Math.min(lot.left, -diff)
          const seq = ++this.seq
          this.events.push({
            kind: 'cancel',
            id: 'C' + seq,
            seq,
            time: update.time,
            side,
            price,
            orderId: lot.id,
            amount,
          })
          diff += amount
          lot.left -= amount
          if (lot.left <= 0) queue.pop()
        }
        if (!queue.length) levels.delete(price)
      }
      touched.clear()
    }
    return this.events
  }

  trades(prints: readonly Trade[]) {
    this.events = []
    for (const { side, price, time, amount } of prints) {
      if ((side !== 'buy' && side !== 'sell') || !(amount > 0)) continue
      const resting = side === 'buy' ? 'sell' : 'buy'
      const queue = this.levels[resting].get(price) ?? []
      this.touched[resting].add(price)
      let remaining = amount
      while (remaining > 0) {
        // 两次深度采样间也会有新单到达，超出可见量的成交先补对应挂单。
        if (!queue.length) this.add(resting, price, remaining, time, queue)
        const lot = queue[0]
        const used = Math.min(remaining, lot.left)
        const seq = ++this.seq
        this.events.push({
          kind: 'trade',
          id: 'T' + seq,
          seq,
          time,
          side,
          price,
          amount: used,
          ...(resting === 'buy' ? { buyOrderId: lot.id } : { sellOrderId: lot.id }),
        })
        remaining -= used
        lot.left -= used
        if (lot.left <= 0) queue.shift()
      }
      if (!queue.length) this.levels[resting].delete(price)
    }
    return this.events
  }
}
