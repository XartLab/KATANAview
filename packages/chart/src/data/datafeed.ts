import type { Bar } from '../model/types'

// 数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线。
// 图表包只认这个接口，不认任何交易所；具体数据源（币安等）在 @katanaview/market。

export type BarsRequest = {
  symbol: string
  interval: string
  /** 只要开盘时间 ≤ end 的；不传 = 最新。 */
  end?: number
  limit: number
  signal: AbortSignal
}

export type Datafeed = {
  /** 升序返回，最多 limit 根。 */
  getBars(request: BarsRequest): Promise<Bar[]>
  /** 返回取消订阅函数。onStatus 报告连接状态（断线重连等）。 */
  subscribeBars(request: { symbol: string; interval: string }, onBar: (bar: Bar) => void, onStatus?: (live: boolean, message?: string) => void): () => void
}

export type FeedStatus = { state: 'loading' | 'ready' | 'empty' | 'error'; live: boolean; loadingHistory: boolean; exhausted: boolean; message?: string }

type FeedChart = {
  setData(bars: readonly Bar[]): void
  prependData(bars: readonly Bar[]): number
  update(bar: Bar): void
  subscribeVisibleRange(listener: (event: { from: number; to: number; count: number }) => void): () => void
}

export type AttachOptions = { symbol: string; interval: string; initial?: number; page?: number; onStatus?: (status: FeedStatus) => void }

const EDGE = 40

export function attachDatafeed(chart: FeedChart, feed: Datafeed, options: AttachOptions): { detach(): void } {
  const abort = new AbortController()
  const initial = options.initial ?? 500
  const page = options.page ?? 500
  let status: FeedStatus = { state: 'loading', live: false, loadingHistory: false, exhausted: false }
  let firstTime = Infinity
  let pending: Bar[] | null = []
  let detached = false

  const report = (patch: Partial<FeedStatus>) => {
    status = { ...status, ...patch }
    if (!detached) options.onStatus?.(status)
  }
  report({})

  const unsubscribe = feed.subscribeBars({ symbol: options.symbol, interval: options.interval }, (bar) => {
    if (detached) return
    if (pending) pending.push(bar)
    else chart.update(bar)
  }, (live, message) => report({ live, message }))

  const stopRange = chart.subscribeVisibleRange((range) => {
    if (detached || status.state !== 'ready' || status.loadingHistory || status.exhausted || range.from > EDGE) return
    report({ loadingHistory: true })
    feed.getBars({ symbol: options.symbol, interval: options.interval, end: firstTime - 1, limit: page, signal: abort.signal })
      .then((bars) => {
        if (detached) return
        const added = bars.length ? chart.prependData(bars) : 0
        if (added > 0) firstTime = Math.min(firstTime, bars[0].time)
        report({ loadingHistory: false, exhausted: added === 0 })
      })
      .catch((error: unknown) => { if (!detached) report({ loadingHistory: false, message: errorText(error) }) })
  })

  feed.getBars({ symbol: options.symbol, interval: options.interval, limit: initial, signal: abort.signal })
    .then((bars) => {
      if (detached) return
      const queued = pending ?? []
      pending = null
      if (bars.length === 0 && queued.length === 0) { report({ state: 'empty', exhausted: true }); return }
      chart.setData(bars)
      firstTime = bars[0]?.time ?? queued[0].time
      for (const bar of queued) chart.update(bar)
      report({ state: 'ready', exhausted: bars.length < initial })
    })
    .catch((error: unknown) => { if (!detached) report({ state: 'error', message: errorText(error) }) })

  return {
    detach() {
      detached = true
      abort.abort()
      unsubscribe()
      stopRange()
    },
  }
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error)
