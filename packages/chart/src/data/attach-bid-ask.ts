// SPDX-License-Identifier: AGPL-3.0-only
import type { BidAsk } from '../model/types'
import type { Datafeed } from './datafeed'
import { OrderBook } from './order-book'

// 把数据源的实时盘口接成图上的买一、卖一：订阅盘口，维护一本订单簿（整本重置、增量给绝对量），每次把最优买卖价交给图。
// 买一卖一是「当下」的状态，不是历史：盘口断线后价格就是过时的，断线时摘掉、重连的整本到了再画，不拿旧价冒充。
// 数据源没有盘口（subscribeDepth 可选）就什么也不画，不拿成交价去凑。

/** 接买一卖一的图：只要能收价（ChartApi 就是）。 */
type BidAskChart = { setBidAsk(quote: BidAsk | null): void }

export function attachBidAsk(chart: BidAskChart, feed: Datafeed, options: { symbol: string }): { detach(): void } {
  if (!feed.subscribeDepth) return { detach() {} }
  let book = new OrderBook()
  let detached = false
  const unsubscribe = feed.subscribeDepth(
    { symbol: options.symbol },
    (update) => {
      if (detached) return
      book.apply(update)
      chart.setBidAsk({ bid: book.bestBid(), ask: book.bestAsk() })
    },
    (live) => {
      if (live || detached) return
      // 断了：旧的整本作废（重连后数据源先推整本，增量没有底会被丢掉），图上的价也摘掉。
      book = new OrderBook()
      chart.setBidAsk(null)
    },
  )
  return {
    detach() {
      if (detached) return
      detached = true
      unsubscribe()
      chart.setBidAsk(null)
    },
  }
}
