// SPDX-License-Identifier: AGPL-3.0-only
import type { DayClose } from '@katanaview/ledger'
import { useEffect, useEffectEvent, useState } from 'react'
import { useResolvedSymbol, type ResolvedSymbol } from '../kit/resolve-symbol'
import { dayCloses } from './nav-view'

// 净值对基准要的日收盘（#2710）：从这个品种已连接的数据源取 from..to 之间的日 K（含 to 所在那根还没走完的；没收盘的那根由净值的纯函数按
// 收盘时刻挡在定版之外，不当成收盘价用）。refresh 变了重取：调用方给「回放到第几天」与成交版本，跨过一个交易日或有新成交就取一次，
// 不在每一步回放都取。取不到写原因，不拿别的价顶替（不画假数据）。

/** 一次最多要多少根日 K：回放一般几周到几个月，2000 根约 8 年交易日（A 股一年约 242 个交易日）。 */
const MAX_BARS = 2000
const DAY_MS = 86_400_000

export type DayClosesState =
  | { state: 'none' }
  | { state: 'pending'; reason: Exclude<ResolvedSymbol['state'], 'ready' | 'idle'> | 'loading'; message?: string }
  | { state: 'ready'; closes: DayClose[] }

export function useDayCloses(symbol: string | null, from: number, to: number, refresh: string): DayClosesState {
  const resolved = useResolvedSymbol(symbol)
  const feed = resolved.state === 'ready' ? resolved.feed : null
  const key = `${symbol} ${refresh} ${feed ? 'ready' : resolved.state}`
  const [loaded, setLoaded] = useState<{ key: string; symbol: string; value: DayClosesState } | null>(null)
  const range = useEffectEvent(() => ({ from, to }))
  useEffect(() => {
    if (!feed || !symbol) return
    const abort = new AbortController()
    const { from, to } = range()
    const limit = Math.min(MAX_BARS, Math.ceil((to - from) / DAY_MS) + 10)
    feed
      .getBars({ symbol, interval: 'D', start: from, end: to, limit, signal: abort.signal })
      .then((bars) => {
        if (!abort.signal.aborted)
          setLoaded({ key, symbol, value: { state: 'ready', closes: dayCloses(bars, symbol) } })
      })
      .catch((error: unknown) => {
        if (abort.signal.aborted) return
        const message = error instanceof Error ? error.message : String(error)
        setLoaded({ key, symbol, value: { state: 'pending', reason: 'failed', message } })
      })
    return () => abort.abort()
  }, [feed, symbol, key])
  if (symbol === null) return { state: 'none' }
  if (resolved.state === 'idle') return { state: 'none' }
  if (resolved.state !== 'ready')
    return {
      state: 'pending',
      reason: resolved.state,
      message: resolved.state === 'failed' ? resolved.message : undefined,
    }
  if (loaded?.key === key) return loaded.value
  // 重取期间先留着同一个品种上一次取到的，曲线不闪成「取数中」
  if (loaded?.symbol === symbol && loaded.value.state === 'ready') return loaded.value
  return { state: 'pending', reason: 'loading' }
}
