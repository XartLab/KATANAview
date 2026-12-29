// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, Datafeed } from '@katanaview/chart'
import { useEffect, useEffectEvent, useState } from 'react'
import { mergeBar } from '../paint/bar-flow'

// 1 分钟 K 线（多股分时的每格 #2236、个股预览的分时 #2985 共用）：先拉最近 limit 根，拉回来之前到的实时那一根先攒着（不漏）；之后实时的并进来。
// 拉不到就过 RETRY_MS 再拉，不留着旧的当新的。做法同品种详情的 use-daily-bars.ts，只是周期换成 1 分钟。

/** 拉不到时过多久再拉：照品种详情日 K 的 10 秒（use-daily-bars.ts）。 */
const RETRY_MS = 10_000

export type IntradayBars =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; bars: readonly Bar[] }

const LOADING: IntradayBars = { state: 'loading' }

export function useIntradayBars(feed: Datafeed | null, sourceId: string, symbol: string, limit: number): IntradayBars {
  const key = `${sourceId} ${symbol} ${limit}`
  const [loaded, setLoaded] = useState<{ key: string; value: IntradayBars }>({ key, value: LOADING })
  const current = useEffectEvent(() => feed)
  useEffect(() => {
    const feed = current()
    if (!feed) return
    const abort = new AbortController()
    let bars: Bar[] = []
    let queued: Bar[] | null = []
    let retry: ReturnType<typeof setTimeout> | undefined
    const publish = () => setLoaded({ key, value: { state: 'ready', bars } })
    const stop = feed.subscribeBars({ symbol, interval: 'M1' }, (bar) => {
      if (queued) {
        queued.push(bar)
        return
      }
      bars = mergeBar(bars, bar, limit)
      publish()
    })
    const load = () => {
      feed
        .getBars({ symbol, interval: 'M1', limit, signal: abort.signal })
        .then((history) => {
          if (abort.signal.aborted) return
          bars = history.slice(-limit)
          for (const bar of queued ?? []) bars = mergeBar(bars, bar, limit)
          queued = null
          publish()
        })
        .catch((error: unknown) => {
          if (abort.signal.aborted) return
          setLoaded({ key, value: { state: 'error', message: error instanceof Error ? error.message : String(error) } })
          retry = setTimeout(load, RETRY_MS)
        })
    }
    load()
    return () => {
      abort.abort()
      clearTimeout(retry)
      stop()
    }
  }, [key, symbol, limit])
  return loaded.key === key ? loaded.value : LOADING
}
