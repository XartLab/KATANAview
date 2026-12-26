// SPDX-License-Identifier: AGPL-3.0-only
import type { Adjust, Bar, Datafeed } from '@katanaview/chart'
import { useSyncExternalStore } from 'react'
import { MAX_SPAN_BARS, type BacktestSpan } from './backtest-setup'

// 按固定区间取回测用的 K 线，跟图上加载了多少无关。区间里都是收了盘的，取过的留着，改参数、改成本不用再取。

/** 一次要多少根（起步值，待定）：小一点进度走得匀，行情源自己还会再分页。 */
const PAGE = 1000
/** 留几段（起步值，待定）。 */
const KEEP = 6

export type SpanRequest = {
  feed: Pick<Datafeed, 'getBars'>
  /** 数据源编号，只用来区分取过的。 */
  source: string
  symbol: string
  interval: string
  adjust: Adjust
  span: Pick<BacktestSpan, 'from' | 'to'>
}

/** capped：太长，只留了后面 MAX_SPAN_BARS 根。 */
export type SpanBars = { bars: readonly Bar[]; capped: boolean }

const cache = new Map<string, SpanBars>()

export const spanBarsKey = ({ source, symbol, interval, adjust, span }: SpanRequest) =>
  JSON.stringify([source, symbol, interval, adjust, span.from, span.to])

/** 从右往左一页页取满整段。取不到就抛错，不拿半段去回测。 */
export async function loadSpanBars(
  request: SpanRequest,
  signal: AbortSignal,
  onLoaded?: (bars: number) => void,
): Promise<SpanBars> {
  const key = spanBarsKey(request)
  const kept = cache.get(key)
  if (kept) {
    cache.delete(key)
    cache.set(key, kept)
    return kept
  }
  const { feed, symbol, interval, adjust, span } = request
  const pages: Bar[][] = []
  let count = 0
  let end = span.to
  while (end >= span.from && count <= MAX_SPAN_BARS) {
    const page = await feed.getBars({ symbol, interval, adjust, start: span.from, end, limit: PAGE, signal })
    signal.throwIfAborted()
    // 只认区间里、比上一页早的：数据源多给的不重复算，也不会原地打转。
    const fresh = page.filter((bar) => bar.time >= span.from && bar.time <= end)
    if (fresh.length === 0) break
    pages.unshift(fresh)
    count += fresh.length
    end = fresh[0]!.time - 1
    onLoaded?.(count)
  }
  const all = pages.flat()
  const loaded = { bars: all.slice(-MAX_SPAN_BARS), capped: all.length > MAX_SPAN_BARS }
  if (all.length > 0) cache.set(key, loaded)
  for (const old of [...cache.keys()].slice(0, -KEEP)) cache.delete(old)
  return loaded
}

/** 正在取的那段取到第几根，按图表面板登，回测面板写出来。 */
let progress: ReadonlyMap<string, number> = new Map()
const listeners = new Set<() => void>()

export function setSpanProgress(chartId: string, bars: number | null) {
  const next = new Map(progress)
  if (bars === null) {
    if (!next.delete(chartId)) return
  } else next.set(chartId, bars)
  progress = next
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** 没在取是 null。 */
export function useSpanProgress(chartId: string | undefined): number | null {
  const read = () => (chartId === undefined ? null : (progress.get(chartId) ?? null))
  return useSyncExternalStore(subscribe, read, read)
}
