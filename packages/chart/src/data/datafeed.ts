import type { Bar } from '../model/types'

// 数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔与盘口是可选的。
// 逐笔与盘口的形状照 Tardis.dev 的归一化数据（trade / book_change）与 TradingView 的 DOMData，2026-10-07 读自其文档。
// 图表包只认这个接口，不认任何交易所；具体数据源在 @katanaview/market。

export type BarsRequest = {
  symbol: string
  interval: string
  /** 只要开盘时间 ≥ start 的；不传 = 不限。 */
  start?: number
  /** 只要开盘时间 ≤ end 的；不传 = 最新。 */
  end?: number
  limit: number
  signal: AbortSignal
}

/** 一笔成交。time 是成交时间（毫秒 epoch）；side 是主动方（吃单方），数据源分不出时是 unknown。 */
export type Trade = { id: string; time: number; price: number; amount: number; side: 'buy' | 'sell' | 'unknown' }

export type TradesRequest = {
  symbol: string
  /** 只要 time ≥ start 的；不传 = 不限。 */
  start?: number
  /** 只要 time ≤ end 的；不传 = 最新。 */
  end?: number
  limit: number
  signal: AbortSignal
}

/** 盘口一档。amount 是这一价位现在的总量（绝对量，不是变化量）；0 表示这一价位没了。 */
export type DepthLevel = { price: number; amount: number }

/** 盘口更新。snapshot 为 true 是整本（先清空再填），否则只含变了的价位。两侧都不保证顺序。 */
export type DepthUpdate = { time: number; snapshot: boolean; bids: DepthLevel[]; asks: DepthLevel[] }

/** 连接状态：live 表示实时订阅连着；message 说明断线、重连等。 */
export type FeedStatusListener = (live: boolean, message?: string) => void

export type Datafeed = {
  /** 升序返回，时间在 [start, end] 里最近的最多 limit 根。 */
  getBars(request: BarsRequest): Promise<Bar[]>
  /** 返回取消订阅函数。 */
  subscribeBars(request: { symbol: string; interval: string }, onBar: (bar: Bar) => void, onStatus?: FeedStatusListener): () => void
  /** 逐笔历史：升序返回，时间在 [start, end] 里最近的最多 limit 笔。数据源没有逐笔就不提供。 */
  getTrades?(request: TradesRequest): Promise<Trade[]>
  /** 实时逐笔：按批推，批内升序，不重不漏。返回取消订阅函数。 */
  subscribeTrades?(request: { symbol: string }, onTrades: (trades: Trade[]) => void, onStatus?: FeedStatusListener): () => void
  /**
   * 实时盘口：先推一次整本，之后推增量。序号与断档由数据源负责：断了就重新取整本再推一次 snapshot。
   * 返回取消订阅函数。数据源没有盘口就不提供。
   */
  subscribeDepth?(request: { symbol: string }, onDepth: (update: DepthUpdate) => void, onStatus?: FeedStatusListener): () => void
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
