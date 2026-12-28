// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type Datafeed } from '@katanaview/chart'
import { useEffect, useState } from 'react'
import type { TopOfBook } from '../order/order-ticket-offset'

// 一个品种的买一、卖一（下单面板的卖出 / 买入两块与「卖一 + N 跳」读数用）：跟图上的 Bid / Ask 一样订实时盘口（chart/bid-ask.ts），
// 只在最优价变了才重渲（盘口每 100ms 推一次，量变了价没变不动）。数据源没有盘口、断线、还没到是 null，不拿最新价顶。

export function useTopOfBook(feed: Datafeed | null, symbol: string | null): TopOfBook | null {
  const [top, setTop] = useState<TopOfBook | null>(null)
  useEffect(() => {
    if (!feed?.subscribeDepth || !symbol) return
    let book = new OrderBook()
    let stopped = false
    const unsubscribe = feed.subscribeDepth(
      { symbol },
      (update) => {
        if (stopped) return
        book.apply(update)
        const bid = book.bestBid()
        const ask = book.bestAsk()
        setTop((current) => (current?.bid === bid && current?.ask === ask ? current : { bid, ask }))
      },
      (live) => {
        if (live || stopped) return
        book = new OrderBook()
        setTop(null)
      },
    )
    return () => {
      stopped = true
      unsubscribe()
      setTop(null)
    }
  }, [feed, symbol])
  return top
}
