// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { useEffect, useState } from 'react'
import type { DataSource } from './source-types'

// 下单用的现价：只认实时订阅推来的，不回头用品种目录里那份（目录是打开时取的，断流以后它就是旧价）。
// 断了就没有价，记下从什么时候断的；要等新的一笔价推来才算恢复，光是连接回来不算。

export type TradeQuote = {
  quote: Quote24h | null
  /** 从什么时候断的（毫秒）；没断（含刚订阅、还在等第一笔）是 null。 */
  lostAt: number | null
}

export const NO_TRADE_QUOTE: TradeQuote = { quote: null, lostAt: null }

/** 盯一个品种的现价，变了就回调；from 是同一个品种上一次盯到的（数据源的声明变了要重订，断开的时刻不能跟着重置）。 */
export function watchTradeQuote(
  source: Pick<DataSource, 'subscribeQuotes' | 'offline'>,
  symbol: string,
  onChange: (next: TradeQuote) => void,
  from: TradeQuote = NO_TRADE_QUOTE,
  now: () => number = Date.now,
): () => void {
  let state = from
  const lose = () => {
    if (state.lostAt !== null) return
    state = { quote: null, lostAt: now() }
    onChange(state)
  }
  // 服务到交易所的连接断了：这时订阅只会先给一份快照、之后不动，不能当现价。恢复时数据源的声明会变，调用方重订。
  if (source.offline !== undefined) {
    lose()
    return () => {}
  }
  return source.subscribeQuotes(
    [symbol],
    (quotes) => {
      const quote = quotes.get(symbol)
      if (!quote) return
      state = { quote, lostAt: null }
      onChange(state)
    },
    (live) => {
      if (!live) lose()
    },
  )
}

type Held = { key: string | null; state: TradeQuote }

const keyOf = (symbol: string | null, source: Pick<DataSource, 'id'> | null) =>
  symbol && source ? `${source.id}|${symbol}` : null

/**
 * 跟着当前品种和数据源走的现价。换了品种、或数据源没了，上一个的价就此作废：换回来也要等新的一笔，
 * 不能把离开前的价捡回来当现价。同一个品种只是数据源的声明变了（重订），价和断开的时刻接着用。
 */
export function createTradeQuoteFollower(onChange: (held: Held) => void) {
  let held: Held = { key: null, state: NO_TRADE_QUOTE }
  const set = (next: Held) => {
    held = next
    onChange(held)
  }
  return (
    symbol: string | null,
    source: Pick<DataSource, 'id' | 'subscribeQuotes' | 'offline'> | null,
  ): (() => void) => {
    const key = keyOf(symbol, source)
    if (held.key !== key) set({ key, state: NO_TRADE_QUOTE })
    if (!symbol || !source) return () => {}
    return watchTradeQuote(source, symbol, (state) => set({ key, state }), held.state)
  }
}

/** 一个品种在它的数据源上的现价（见文件头）；没有品种或数据源时是空的。 */
export function useTradeQuote(symbol: string | null, source: DataSource | null): TradeQuote {
  const [held, setHeld] = useState<Held>({ key: null, state: NO_TRADE_QUOTE })
  const [follow] = useState(() => createTradeQuoteFollower(setHeld))
  useEffect(() => follow(symbol, source), [symbol, source, follow])
  // 换了品种的那一帧，上一个品种的价也不算
  return held.key === keyOf(symbol, source) ? held.state : NO_TRADE_QUOTE
}
