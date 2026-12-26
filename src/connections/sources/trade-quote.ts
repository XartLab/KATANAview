// SPDX-License-Identifier: AGPL-3.0-only
import type { Quote24h } from '@katanaview/market/instruments'
import { useEffect, useRef, useState } from 'react'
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

/** 一个品种在它的数据源上的现价（见文件头）；没有品种或数据源时是空的。 */
export function useTradeQuote(symbol: string | null, source: DataSource | null): TradeQuote {
  const key = symbol && source ? `${source.id}|${symbol}` : null
  const [held, setHeld] = useState<{ key: string | null; state: TradeQuote }>({ key, state: NO_TRADE_QUOTE })
  const latest = useRef(held)
  useEffect(() => {
    if (!symbol || !source) return
    const from = latest.current.key === key ? latest.current.state : NO_TRADE_QUOTE
    return watchTradeQuote(
      source,
      symbol,
      (state) => {
        latest.current = { key, state }
        setHeld(latest.current)
      },
      from,
    )
  }, [symbol, source, key])
  // 换了品种，上一个品种的价不算
  return held.key === key ? held.state : NO_TRADE_QUOTE
}
