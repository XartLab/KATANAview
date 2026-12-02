// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed } from '@katanaview/chart'
import { useEffect, useEffectEvent, useState } from 'react'
import { applyDepth, emptyBook, topOfBook, type Book } from './symbol-details-model'

// 品种详情的五档（#2168）：订阅数据源的盘口（subscribeDepth），整本、增量收成一本，只留两侧各前五档。
// 数据源没有盘口（A 股公开数据内置的没有，要在「连接 › A 股数据源」里把「五档盘口」指到有盘口的源，#1614）时不订阅，调用方写原因。
// 断线时数据源自己重发整本；这里只在前五档变了才更新界面，免得盘口每个增量都重画。

export type DepthBook = { state: 'loading' } | { state: 'ready'; book: Book; live: boolean }

const LOADING: DepthBook = { state: 'loading' }
const same = (a: Book, b: Book) => JSON.stringify(a) === JSON.stringify(b)

export function useDepthBook(feed: Datafeed, symbol: string, enabled: boolean): DepthBook {
  const [loaded, setLoaded] = useState<{ key: string; value: DepthBook }>({ key: symbol, value: LOADING })
  const current = useEffectEvent(() => feed)
  useEffect(() => {
    if (!enabled) return
    const source = current()
    if (!source.subscribeDepth) return
    let book = emptyBook()
    let shown: Book | null = null
    let live = false
    const stop = source.subscribeDepth(
      { symbol },
      (update) => {
        book = applyDepth(book, update)
        const top = topOfBook(book)
        if (shown && same(shown, top)) return
        shown = top
        setLoaded({ key: symbol, value: { state: 'ready', book: top, live } })
      },
      (isLive) => {
        live = isLive
        if (shown) setLoaded({ key: symbol, value: { state: 'ready', book: shown, live } })
      },
    )
    return stop
  }, [symbol, enabled])
  return enabled && loaded.key === symbol ? loaded.value : LOADING
}
