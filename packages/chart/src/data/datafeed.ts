import type { Bar, PriceVolume } from '../model/types'

// 数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔与盘口是可选的。
// 逐笔与盘口的形状照 Tardis.dev 的归一化数据（trade / book_change）与 TradingView 的 DOMData，2026-10-07 读自其文档。
// 成交前后的买一卖一照 ATAS 的 CumulativeTrade（PreviousBid / PreviousAsk、NewBid / NewAsk）；盘口历史照 OpenMarket 的
// 订单簿热力图接口（blockSize 是价格桶、maxDepth 是每侧几档、按离最优价从近到远）；两者 2026-10-07 读自其文档。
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

/** 买一卖一：价格与该档挂单量（量的单位同成交的 amount）。 */
export type Quote = { bid: number; bidSize: number; ask: number; askSize: number }

/**
 * 一笔成交。time 是成交时间（毫秒 epoch）；side 是主动方（吃单方），数据源分不出时是 unknown。
 * before / after：成交前、成交后的买一卖一，由数据源在撮合顺序里算好下发；给不了就不填（依赖它的列与配色显示为空，不猜）。
 * 按撮合顺序，后一笔的 before 就是前一笔的 after。同一张主动单扫出的几笔（同一毫秒）盘口在整张单撮合完才变：
 * 前几笔的 after 与 before 相同，所以扫过卖一（买一）的那几笔价格在 before 的卖一之上（买一之下）。
 */
export type Trade = {
  id: string
  time: number
  price: number
  amount: number
  side: 'buy' | 'sell' | 'unknown'
  before?: Quote
  after?: Quote
}

/**
 * 一笔强平（照 Tardis.dev 归一化数据的 liquidation 与币安 forceOrder 流，2026-10-09 读自其文档）：side 是强平单的方向，
 * sell 是多头仓位被强平（强平单卖出），buy 是空头仓位被强平。amount 是数量（基础币，同成交）。
 */
export type Liquidation = { id: string; time: number; price: number; amount: number; side: 'buy' | 'sell' }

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

/** 某一刻的整本（合并、截档之后）。bids 从高到低，asks 从低到高；空档不给。 */
export type DepthSnapshot = { time: number; bids: DepthLevel[]; asks: DepthLevel[] }

export type DepthHistoryRequest = {
  symbol: string
  /** 第一本的时刻。 */
  start: number
  /** 最后一本不晚于它（也不晚于现在）。 */
  end: number
  /** 采样间隔，毫秒。 */
  step: number
  /** 价格桶（价格单位），不传 = 最小价位。买盘往下归到桶的下沿、卖盘往上归到上沿（跟 DOM 合并档位一样）。 */
  group?: number
  /** 每侧从最优价所在的桶往外数几个桶（每个宽 group），空桶不给；不传 = 数据源默认。 */
  depth?: number
  signal: AbortSignal
}

export type VolumeAtPriceRequest = {
  symbol: string
  /** 成交时间在 [start, end] 里的（end 不晚于现在）。 */
  start: number
  end: number
  /** 价格桶（价格单位），不传 = 最小价位。 */
  group?: number
  signal: AbortSignal
}

/** 连接状态：live 表示实时订阅连着；message 说明断线、重连等。 */
export type FeedStatusListener = (live: boolean, message?: string) => void

export type Datafeed = {
  /** 升序返回，时间在 [start, end] 里最近的最多 limit 根。 */
  getBars(request: BarsRequest): Promise<Bar[]>
  /** 返回取消订阅函数。 */
  subscribeBars(
    request: { symbol: string; interval: string },
    onBar: (bar: Bar) => void,
    onStatus?: FeedStatusListener,
  ): () => void
  /** 逐笔历史：升序返回，时间在 [start, end] 里最近的最多 limit 笔。数据源没有逐笔就不提供。 */
  getTrades?(request: TradesRequest): Promise<Trade[]>
  /** 实时逐笔：按批推，批内升序，从订阅那一刻起不重不漏（断线重连的空档由数据源补上，跟盘口一样）。返回取消订阅函数。 */
  subscribeTrades?(
    request: { symbol: string },
    onTrades: (trades: Trade[]) => void,
    onStatus?: FeedStatusListener,
  ): () => void
  /** 强平历史：升序返回，时间在 [start, end] 里最近的最多 limit 笔；规则同 getTrades。数据源没有强平就不提供。 */
  getLiquidations?(request: TradesRequest): Promise<Liquidation[]>
  /** 实时强平：按批推，批内升序，不重不漏（规则同 subscribeTrades）。返回取消订阅函数。 */
  subscribeLiquidations?(
    request: { symbol: string },
    onLiquidations: (liquidations: Liquidation[]) => void,
    onStatus?: FeedStatusListener,
  ): () => void
  /**
   * 实时盘口：先推一次整本，之后推增量。序号与断档由数据源负责：断了就重新取整本再推一次 snapshot。
   * 返回取消订阅函数。数据源没有盘口就不提供。
   */
  subscribeDepth?(
    request: { symbol: string },
    onDepth: (update: DepthUpdate) => void,
    onStatus?: FeedStatusListener,
  ): () => void
  /**
   * 盘口历史：时间升序，从 start 起每 step 毫秒一本，每本是那一刻的整本，按 group 合并、每侧截 depth 个桶。
   * 起点之前（数据源没有记录的时刻）那一本两侧都是空的。数据源没有盘口历史就不提供。
   */
  getDepthHistory?(request: DepthHistoryRequest): Promise<DepthSnapshot[]>
  /**
   * 一段时间里按价格桶汇总的成交，价格升序，只给有成交的桶。由数据源算好：一周、一个月的逐笔太多，不拉到前端再加。
   * 数据源没有就不提供，不拿 K 线去凑。
   */
  getVolumeAtPrice?(request: VolumeAtPriceRequest): Promise<PriceVolume[]>
}

export type FeedStatus = {
  state: 'loading' | 'ready' | 'empty' | 'error'
  live: boolean
  loadingHistory: boolean
  exhausted: boolean
  message?: string
}

/** 接数据的序列：主序列或加上的序列（chart.mainSeries() / chart.addSeries() 给的）。 */
type FeedSeries = {
  setData(bars: readonly Bar[]): void
  prependData(bars: readonly Bar[]): number
  update(bar: Bar): void
}

/** 接数据的图：看到左边快到头时主序列往左翻页；加上的序列看主序列最早那一根。 */
type FeedChart = {
  mainSeries(): FeedSeries & { bars(): readonly Bar[] }
  subscribeVisibleRange(listener: (event: { from: number; to: number; count: number }) => void): () => void
}

/**
 * series：加上的序列（#145）；给了就把数据放进它，往左补到主序列最早那一根（主序列补了历史就跟着补），不看可见范围。
 * 不给就放进主序列，看到左边快到头时往左翻一页。
 */
export type AttachOptions = {
  symbol: string
  interval: string
  initial?: number
  page?: number
  onStatus?: (status: FeedStatus) => void
  series?: FeedSeries
}

const EDGE = 40

export function attachDatafeed(chart: FeedChart, feed: Datafeed, options: AttachOptions): { detach(): void } {
  const main = chart.mainSeries()
  const series = options.series ?? main
  const abort = new AbortController()
  const initial = options.initial ?? 500
  const page = options.page ?? 500
  const request = { symbol: options.symbol, interval: options.interval, signal: abort.signal }
  let status: FeedStatus = { state: 'loading', live: false, loadingHistory: false, exhausted: false }
  let firstTime = Infinity
  /** 加上的序列：已经问过数据源、补到了哪个时刻（再往前没有）；主序列再往左翻页、早过它了才再问。 */
  let reached = Infinity
  let pending: Bar[] | null = []
  let detached = false

  const report = (patch: Partial<FeedStatus>) => {
    status = { ...status, ...patch }
    if (!detached) options.onStatus?.(status)
  }
  report({})

  /** 往左补一段：从 start（可不给）到自己最早一根之前，最多 page 根；返回补进去几根。 */
  const loadOlder = async (start?: number): Promise<number> => {
    const bars = await feed.getBars({
      ...request,
      ...(start === undefined ? {} : { start }),
      end: firstTime - 1,
      limit: page,
    })
    if (detached) return 0
    const added = bars.length ? series.prependData(bars) : 0
    if (added > 0) firstTime = Math.min(firstTime, bars[0].time)
    return added
  }

  const unsubscribe = feed.subscribeBars(
    { symbol: options.symbol, interval: options.interval },
    (bar) => {
      if (detached) return
      if (pending) pending.push(bar)
      else series.update(bar)
    },
    (live, message) => report({ live, message }),
  )

  /** 主序列：看到左边快到头时往左翻一页。 */
  const pageLeft = (from: number) => {
    if (status.state !== 'ready' || status.loadingHistory || status.exhausted || from > EDGE) return
    report({ loadingHistory: true })
    loadOlder()
      .then((added) => report({ loadingHistory: false, exhausted: added === 0 }))
      .catch((error: unknown) => {
        if (!detached) report({ loadingHistory: false, message: errorText(error) })
      })
  }

  /** 加上的序列：主序列最早那一根比自己早，就往左一页一页补，补到盖住它，或者那段时间数据源没有了。 */
  const follow = async () => {
    if (status.state !== 'ready' || status.loadingHistory) return
    report({ loadingHistory: true })
    try {
      while (!detached) {
        const target = main.bars()[0]?.time
        if (target === undefined || Math.min(firstTime, reached) <= target) break
        if ((await loadOlder(target)) === 0) {
          reached = target
          break
        }
      }
      report({ loadingHistory: false })
    } catch (error: unknown) {
      if (!detached) report({ loadingHistory: false, message: errorText(error) })
    }
  }

  // 可见范围的事件在边缘挪了不到一根时也发（给宿主跟拖动用）；翻页只看整根序号变没变，跟以前一样。
  let seenRange = ''
  const stopRange = chart.subscribeVisibleRange((range) => {
    if (detached) return
    const key = `${range.from}:${range.to}:${range.count}`
    if (key === seenRange) return
    seenRange = key
    if (options.series) void follow()
    else pageLeft(range.from)
  })

  feed
    .getBars({ ...request, limit: initial })
    .then((bars) => {
      if (detached) return
      const queued = pending ?? []
      pending = null
      if (bars.length === 0 && queued.length === 0) {
        report({ state: 'empty', exhausted: true })
        return
      }
      series.setData(bars)
      firstTime = bars[0]?.time ?? queued[0].time
      for (const bar of queued) series.update(bar)
      report({ state: 'ready', exhausted: bars.length < initial })
      if (options.series) void follow()
    })
    .catch((error: unknown) => {
      if (!detached) report({ state: 'error', message: errorText(error) })
    })

  return {
    detach() {
      detached = true
      abort.abort()
      unsubscribe()
      stopRange()
    },
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
