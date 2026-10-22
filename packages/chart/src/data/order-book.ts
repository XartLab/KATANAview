// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthLevel, DepthUpdate } from './datafeed'

// 按 Datafeed 的盘口约定维护一本盘口：整本即重置，增量给绝对量，0 删掉这一价位（照 Tardis 的 book_change）。
// DOM 与热力图共用。价位按价格本身作键：同一数据源对同一价位给出的数一样，不做容差匹配。

export class OrderBook {
  /** 价格 → 量。 */
  readonly bids = new Map<number, number>()
  readonly asks = new Map<number, number>()
  /** 最近一次更新的时间；还没收到整本时是 null，这时的增量没有底，会被丢掉。 */
  time: number | null = null
  private best = { bid: null as number | null, ask: null as number | null, dirty: false }

  apply(update: DepthUpdate): void {
    if (update.snapshot) {
      this.bids.clear()
      this.asks.clear()
      this.best.dirty = true
    } else if (this.time === null) {
      return
    }
    this.time = update.time
    this.merge(this.bids, update.bids, 'bid')
    this.merge(this.asks, update.asks, 'ask')
  }

  /** 最高买价；没有买单是 null。 */
  bestBid(): number | null {
    this.refresh()
    return this.best.bid
  }

  /** 最低卖价；没有卖单是 null。 */
  bestAsk(): number | null {
    this.refresh()
    return this.best.ask
  }

  private merge(side: Map<number, number>, levels: readonly DepthLevel[], key: 'bid' | 'ask'): void {
    const better = key === 'bid' ? (a: number, b: number) => a > b : (a: number, b: number) => a < b
    for (const { price, amount } of levels) {
      if (amount > 0) {
        side.set(price, amount)
        const current = this.best[key]
        if (!this.best.dirty && (current === null || better(price, current))) this.best[key] = price
      } else if (side.delete(price) && price === this.best[key]) {
        this.best.dirty = true
      }
    }
  }

  private refresh(): void {
    if (!this.best.dirty) return
    this.best.bid = extreme(this.bids, Math.max)
    this.best.ask = extreme(this.asks, Math.min)
    this.best.dirty = false
  }
}

function extreme(side: Map<number, number>, pick: (a: number, b: number) => number): number | null {
  let result: number | null = null
  for (const price of side.keys()) result = result === null ? price : pick(result, price)
  return result
}
