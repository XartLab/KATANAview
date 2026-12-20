// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust, Bar, Datafeed } from '@katanaview/chart'
import { useEffect, useEffectEvent, useState } from 'react'
import { mergeBar } from '../kit/paint/bar-flow'
import { DAILY_BARS } from './symbol-details-model'

// 品种详情要的日 K：先拉最近 DAILY_BARS 根，拉回来之前到的实时那一根先攒着（跟成交量统计一样，不漏）；之后实时的更新并进来。
// 拉不到就过 RETRY_MS 再拉，不留着旧的当新的。at 是数据到的那一刻按数据源时钟读的时间（绩效的区间起点按它算，渲染时不取时间）。

/** 拉不到日 K 时过多久再拉：照成交量统计的 10 秒（volume-stats-painter.ts）。 */
const RETRY_MS = 10_000

export type DailyBars =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; bars: readonly Bar[]; at: number }

const LOADING: DailyBars = { state: 'loading' }

export function useDailyBars(
  feed: Datafeed,
  now: () => number,
  sourceId: string,
  symbol: string,
  adjust: Adjust = 'none',
): DailyBars {
  const key = `${sourceId} ${symbol} ${adjust}`
  const [loaded, setLoaded] = useState<{ key: string; value: DailyBars }>({ key, value: LOADING })
  const current = useEffectEvent(() => ({ feed, now }))
  useEffect(() => {
    const { feed, now } = current()
    const abort = new AbortController()
    let bars: Bar[] = []
    let queued: Bar[] | null = []
    let retry: ReturnType<typeof setTimeout> | undefined
    const publish = () => setLoaded({ key, value: { state: 'ready', bars, at: now() } })
    const stop = feed.subscribeBars({ symbol, interval: 'D', adjust }, (bar) => {
      if (queued) {
        queued.push(bar)
        return
      }
      bars = mergeBar(bars, bar, DAILY_BARS)
      publish()
    })
    const load = () => {
      feed
        .getBars({ symbol, interval: 'D', adjust, limit: DAILY_BARS, signal: abort.signal })
        .then((history) => {
          if (abort.signal.aborted) return
          bars = history.slice(-DAILY_BARS)
          for (const bar of queued ?? []) bars = mergeBar(bars, bar, DAILY_BARS)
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
  }, [key, symbol, adjust])
  return loaded.key === key ? loaded.value : LOADING
}
