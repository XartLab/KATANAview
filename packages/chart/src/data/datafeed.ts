// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, PriceVolume } from '../model/types'
import type { Order } from './order-tally'

// 出口 @katanaview/chart/datafeed：只有数据源接口的类型（不碰 DOM），本机服务的 Node 代码也能引用，类型检查不会拖进整个图表引擎。
export type { Bar, PriceVolume }

// 数据源接口照 TradingView Charting Library 的 Datafeed：拉历史（向左翻页）+ 订阅实时 K 线；逐笔与盘口是可选的。
// 逐笔与盘口的形状照 Tardis.dev 的归一化数据（trade / book_change）与 TradingView 的 DOMData，2026-10-07 读自其文档。
// 成交前后的买一卖一照 ATAS 的 CumulativeTrade（PreviousBid / PreviousAsk、NewBid / NewAsk）；盘口历史照 OpenMarket 的
// 订单簿热力图接口（blockSize 是价格桶、maxDepth 是每侧几档、按离最优价从近到远）；两者 2026-10-07 读自其文档。
// 图表包只认这个接口，不认任何交易所；具体数据源在 @katanaview/market。

/**
 * 复权（#460）：none 不复权；forward 前复权（最新一根是真实成交价，更早的按比例往下调）；backward 后复权（最早一根是真实成交价，之后的按比例往上调）。
 * 由数据源按比例口径算好下发，图表只认结果；数据源不支持复权就不该收到 none 以外的值。
 */
export type Adjust = 'none' | 'forward' | 'backward'

export type BarsRequest = {
  symbol: string
  interval: string
  /** 复权方式；不传 = none。 */
  adjust?: Adjust
  /** 只要开盘时间 ≥ start 的；不传 = 不限。 */
  start?: number
  /** 只要开盘时间 ≤ end 的；不传 = 最新。 */
  end?: number
  limit: number
  signal: AbortSignal
  /**
   * 给了才许拿离线数据（本机的行情文件、本机存的日线）答；拿离线数据答的时候叫一声。只有看图的请求给：
   * 提醒、扫描、回测、策略这些判断不给，联网的全断了就照旧报错。
   */
  offline?: (data: OfflineData) => void
}

/** 这次答的是离线数据：哪个来源、数据到哪天（YYYY-MM-DD，不知道是 null）。 */
export type OfflineData = { source: string; through: string | null }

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

/**
 * 一条逐笔委托事件（A 股 L2 委托级）。形状照沪深交易所逐笔委托 / 逐笔成交的字段：委托有委托号，成交带买卖双方委托号。
 * - add：挂一笔新委托，orderId 与方向、价格、数量。
 * - cancel：撤掉某笔委托的剩余量，amount 是撤掉的量。
 * - trade：一笔成交，buyOrderId / sellOrderId 是双方委托号（某一方是市价或已不在簿上时为空），side 是主动方。
 * seq 在这个品种这一天里严格递增，按它排序；id 是 seq 的字符串（断线续订按 time + id 接上，同逐笔）；time 是毫秒 epoch。DBN MBO（决策记录 0044）是数据接入侧格式，映射到这里另做。
 */
export type OrderEvent =
  | {
      seq: number
      id: string
      time: number
      kind: 'add'
      orderId: string
      side: 'buy' | 'sell'
      price: number
      amount: number
    }
  | {
      seq: number
      id: string
      time: number
      kind: 'cancel'
      orderId: string
      side: 'buy' | 'sell'
      price: number
      amount: number
    }
  | {
      seq: number
      id: string
      time: number
      kind: 'trade'
      price: number
      amount: number
      side: 'buy' | 'sell' | 'unknown'
      buyOrderId?: string
      sellOrderId?: string
    }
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
export type DepthUpdate = {
  time: number
  snapshot: boolean
  bids: DepthLevel[]
  asks: DepthLevel[]
  /** 可选的同批委托事件。整本时从空队列重建，后续按 seq 推进。 */
  orderEvents?: OrderEvent[]
}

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

/**
 * 数据源自己存着的逐笔覆盖到哪儿（数据源边收边存、缺的往回补）：从要的那段的末尾往回，连续有记录到 from（含）；from 之前为什么没有看 rest：
 * complete 整段都有；filling 正在补，过一会儿再要就更早；lost 是 lost 那一段不会补了（交易所给不出，或没让补那么早），再往前可能还有；end 不会再有更早的（保留天数或容量到头了）。
 * 末尾那一刻就没有记录时 from 比要的末尾还晚。gaps 是这一段里的缺口，升序。
 */
export type TradeCoverage = {
  from: number
  rest: 'complete' | 'filling' | 'lost' | 'end'
  lost?: { from: number; to: number }
  gaps: { from: number; to: number; lost: boolean }[]
}

export type TradeCoverageRequest = { symbol: string; start: number; end: number; signal: AbortSignal }

export type TradeBarsRequest = {
  symbol: string
  /** 时间柱的桶长，桶从每个 UTC 日 0 点起算。 */
  ms: number
  tickSize: number
  start: number
  /** 不传 = 到最新一笔。 */
  end?: number
  signal: AbortSignal
}

/**
 * 从存着的逐笔建好的时间柱（带价位明细，规则同 tradeBars）：只有整根都有记录的柱，从 from 那根起。
 * 每根都带单笔大小（orderSizes、bigOrders），用 order-tally.ts 那一份算；缺了这两样的不能当成没有大单，图表改从逐笔重建。
 * edge 是算到的最后一笔的时刻与那一毫秒的成交 id，实时成交从它之后接着算；order 是最后那张主动单，同一毫秒后面还有几笔时接在它上面。
 */
export type RecordedBars = TradeCoverage & { bars: Bar[]; edge: TradeEdge }

export type TradeEdge = { time: number; ids: string[]; order: Order | null }

/** 订阅实时 K 线的请求；adjust 同 BarsRequest（不传 = none）。 */
/** offline：这张图许用离线历史（getBars 给了 offline 的那张）；联网的历史回来时数据源叫它整段重取。 */
export type BarsSubscription = { symbol: string; interval: string; adjust?: Adjust; offline?: true }

/** 连接状态：live 表示实时订阅连着；message 说明断线、重连等。 */
export type FeedStatusListener = (live: boolean, message?: string) => void

export type Datafeed = {
  /** 升序返回，时间在 [start, end] 里最近的最多 limit 根。 */
  getBars(request: BarsRequest): Promise<Bar[]>
  /**
   * 返回取消订阅函数。onResetCacheNeeded：数据源发现补不全（例如断线太久、超过它能续传的根数，图上会缺一段），
   * 叫图表丢掉缓存、整张重取（图表按已加载的根数重新 getBars，重取期间到的实时柱排着）。
   * 形状与语义照 TradingView Charting Library 的 subscribeBars 的 onResetCacheNeededCallback（触发图表重新 getBars，
   * 即它的 chart.resetData()），2026-10-22 参照图表包 0007 当时读到的形状，其文档本次未重读，待核对。
   */
  subscribeBars(
    request: BarsSubscription,
    onBar: (bar: Bar) => void,
    onStatus?: FeedStatusListener,
    onResetCacheNeeded?: () => void,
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
  /** 逐笔委托历史：按 seq 升序，时间在 [start, end] 里最近的最多 limit 条。数据源没有委托级数据就不提供。 */
  getOrderEvents?(request: TradesRequest): Promise<OrderEvent[]>
  /**
   * 实时逐笔委托：按批推，批内按 seq 升序，不重不漏（规则同 subscribeTrades）。返回取消订阅函数。
   * onResetNeeded：数据源补不全断线期间的委托（断得太久、超过续传上限）时叫一声。委托是有状态的增量，少一段盘口就错到收盘，
   * 消费方要作废手上的盘口、从交易日开盘整日重拉重建（同 subscribeBars 的 onResetCacheNeeded，#2638）。
   */
  subscribeOrderEvents?(
    request: { symbol: string },
    onEvents: (events: OrderEvent[]) => void,
    onStatus?: FeedStatusListener,
    onResetNeeded?: () => void,
  ): () => void
  /**
   * 实时盘口：先推一次整本，之后推增量。序号与断档由数据源负责：断了就重新取整本再推一次 snapshot。
   * 返回取消订阅函数。数据源没有盘口就不提供。
   */
  subscribeDepth?(
    request: { symbol: string; withOrders?: boolean; paperAccount?: string },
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
  /** 数据源存着的逐笔覆盖到哪儿；这个品种没有在存回 null（getTrades 照旧能用，只是要现取）。数据源不存逐笔就不提供。 */
  getTradeCoverage?(request: TradeCoverageRequest): Promise<TradeCoverage | null>
  /** 从存着的逐笔建好的时间柱；没有在存回 null。一天的逐笔有几百万笔，不拉到前端再建。 */
  getTradeBars?(request: TradeBarsRequest): Promise<RecordedBars | null>
}

export type FeedStatus = {
  state: 'loading' | 'ready' | 'empty' | 'error'
  live: boolean
  loadingHistory: boolean
  exhausted: boolean
  message?: string
  /**
   * 往左翻页这次没取到的原因（数据源抛了错）：跟 exhausted（数据源说没有更早的了）不同，再往左拖会重试；下一页取到了就清掉。
   */
  historyError?: string
  /** 图上有离线数据：older 为真是只有往左补的那段是，否则最新一段就是（停在 through 那天）。 */
  offline?: OfflineData & { older: boolean }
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
  /** 复权方式，原样带进 getBars 与 subscribeBars；不传 = 不复权（请求里也不带这一项）。 */
  adjust?: Adjust
  /** 看图的才给 'allow'：联网的取不到时许用离线历史，状态里写明（FeedStatus.offline）。 */
  offline?: 'allow'
}

const EDGE = 40
/** loadUntil 一次拉多少根；图上最多放多少根。 */
const HISTORY_PAGE = 1000
const HISTORY_MAX_BARS = 100_000

/** loadUntil 的结果：covered 最早一根不晚于要的时刻；exhausted 数据源没有更早的了；capped 补到了根数上限还没到。 */
export type HistoryReach = 'covered' | 'exhausted' | 'capped'

export type DatafeedHandle = {
  detach(): void
  /**
   * 往左补历史，直到最早一根不晚于 time、数据源没有更早的，或图上有 maxBars 根（默认十万）为止；补到的一次放进去，视图不动。
   * 数据还没到、出错、没有数据时直接返回 exhausted。补的时候状态报 loadingHistory；拉取失败时先把已拉到的放进去，再抛错。
   */
  loadUntil(time: number, options?: { maxBars?: number }): Promise<HistoryReach>
}

export function attachDatafeed(chart: FeedChart, feed: Datafeed, options: AttachOptions): DatafeedHandle {
  const main = chart.mainSeries()
  const series = options.series ?? main
  const abort = new AbortController()
  const initial = options.initial ?? 500
  const page = options.page ?? 500
  const adjust = options.adjust && options.adjust !== 'none' ? { adjust: options.adjust } : {}
  const request = { symbol: options.symbol, interval: options.interval, ...adjust, signal: abort.signal }
  let status: FeedStatus = { state: 'loading', live: false, loadingHistory: false, exhausted: false }
  let firstTime = Infinity
  /** 加上的序列：已经问过数据源、补到了哪个时刻（再往前没有）；主序列再往左翻页、早过它了才再问。 */
  let reached = Infinity
  let pending: Bar[] | null = []
  let detached = false
  /** 图上这条序列大致有几根（loadUntil 按它封顶）。 */
  let count = 0
  /** 正在往左补的那一件事（翻页、跟着补、loadUntil 一次只做一件）。 */
  let busy: Promise<unknown> | null = null
  const hold = <T>(task: Promise<T>): Promise<T> => {
    const settled: Promise<void> = task
      .then(
        () => {},
        () => {},
      )
      .then(() => {
        if (busy === settled) busy = null
      })
    busy = settled
    return task
  }

  const report = (patch: Partial<FeedStatus>) => {
    status = { ...status, ...patch }
    if (!detached) options.onStatus?.(status)
  }
  report({})

  /** 一次取数带上的离线许可：note() 是这次取到的离线标记，联网的是 undefined。 */
  const asking = () => {
    let data: OfflineData | undefined
    return {
      extra: options.offline === 'allow' ? { offline: (found: OfflineData) => void (data = found) } : {},
      note: () => data,
    }
  }
  /** 往左补到的那段是离线的：最新一段是不是离线照旧。 */
  const older = (data: OfflineData | undefined) => {
    if (data) report({ offline: { ...data, older: status.offline?.older ?? true } })
  }

  /** 往左补一段：从 start（可不给）到自己最早一根之前，最多 page 根；返回补进去几根。 */
  const loadOlder = async (start?: number): Promise<number> => {
    const asked = asking()
    const bars = await feed.getBars({
      ...request,
      ...asked.extra,
      ...(start === undefined ? {} : { start }),
      end: firstTime - 1,
      limit: page,
    })
    if (detached) return 0
    older(asked.note())
    const added = bars.length ? series.prependData(bars) : 0
    if (added > 0) {
      firstTime = Math.min(firstTime, bars[0].time)
      count += added
    }
    return added
  }

  const unsubscribe = feed.subscribeBars(
    {
      symbol: options.symbol,
      interval: options.interval,
      ...adjust,
      ...(options.offline === 'allow' ? { offline: true as const } : {}),
    },
    (bar) => {
      if (detached) return
      if (pending) pending.push(bar)
      else if (status.state === 'empty') {
        series.setData([bar])
        firstTime = bar.time
        count = 1
        report({ state: 'ready', exhausted: false })
        if (options.series) follow()
      } else series.update(bar)
    },
    (live, message) => report({ live, message }),
    () => void resetData(),
  )

  /** 主序列：看到左边快到头时往左翻一页。 */
  const pageLeft = (from: number) => {
    if (status.state !== 'ready' || status.loadingHistory || status.exhausted || from > EDGE) return
    report({ loadingHistory: true })
    void hold(
      loadOlder()
        .then((added) => report({ loadingHistory: false, exhausted: added === 0, historyError: undefined }))
        .catch((error: unknown) => {
          // 这一页没取到不是到头：不标 exhausted，看到左边时再翻会重试；原因单独报，宿主写在图上（不跟实时行情的说明混在 message 里）。
          if (!detached) report({ loadingHistory: false, historyError: errorText(error) })
        }),
    )
  }

  /** 加上的序列：主序列最早那一根比自己早，就往左一页一页补，补到盖住它，或者那段时间数据源没有了。 */
  const follow = () => {
    if (status.state !== 'ready' || status.loadingHistory) return
    report({ loadingHistory: true })
    void hold(followOlder())
  }
  const followOlder = async () => {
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
    if (options.series) follow()
    else pageLeft(range.from)
  })

  const first = asking()
  const initialLoad = feed
    .getBars({ ...request, ...first.extra, limit: initial })
    .then((bars) => {
      if (detached) return
      const queued = pending ?? []
      pending = null
      series.setData(bars)
      if (bars.length === 0 && queued.length === 0) {
        report({ state: 'empty', exhausted: true })
        return
      }
      count = bars.length
      firstTime = bars[0]?.time ?? queued[0].time
      for (const bar of queued) series.update(bar)
      // 第一批不满 initial 根时不直接当到头：数据源可能只是这次没取全（A 股分钟线腾讯给了最近 320 根、更早的那段这次没取到，#3032），
      // 看到左边时再翻一页，回空才到头。多花一次请求，换来不把「这次没取到」误报成「没有了」。
      const found = first.note()
      report({ state: 'ready', exhausted: false, ...(found ? { offline: { ...found, older: false } } : {}) })
      if (options.series) follow()
    })
    .catch((error: unknown) => {
      if (!detached) report({ state: 'error', message: errorText(error) })
    })

  /**
   * 数据源说补不全：丢掉缓存，按图上已有的根数（至少 initial）重新取最新的一段放进去，取的期间到的实时柱排着，取完补上。
   * 连着来几次只认最后一次；初次加载还没完时它自己取的就是最新的，不用再取。
   */
  let resetting = 0
  const resetData = async () => {
    if (detached || status.state === 'empty') return
    // 同步先排上：通知到取数开始之间到的实时柱不能直接放进图（马上要被整张换掉）。
    pending ??= []
    await initialLoad
    if (detached || status.state !== 'ready') return
    const mine = ++resetting
    pending ??= []
    try {
      const asked = asking()
      const bars = await feed.getBars({ ...request, ...asked.extra, limit: Math.max(initial, count) })
      if (detached || mine !== resetting) return
      const found = asked.note()
      report({ offline: found ? { ...found, older: false } : undefined })
      const queued = pending ?? []
      pending = null
      if (bars.length > 0) {
        series.setData(bars)
        count = bars.length
        firstTime = bars[0].time
        reached = Infinity
      }
      for (const bar of queued) series.update(bar)
      if (options.series) follow()
    } catch (error: unknown) {
      if (detached || mine !== resetting) return
      for (const bar of pending ?? []) series.update(bar)
      pending = null
      report({ message: errorText(error) })
    }
  }

  /** 一页一页往左拉到 time 之前（不带 start：休市的空档里要看到空档前的最后一根），拉到的攒着，最后一次放进去。 */
  const loadBack = async (time: number, maxBars: number): Promise<HistoryReach> => {
    report({ loadingHistory: true })
    const chunks: Bar[][] = []
    let first = firstTime
    let total = count
    let capped = false
    let drained = false
    try {
      while (!detached && first > time) {
        if (total >= maxBars) {
          capped = true
          break
        }
        const asked = asking()
        const limit = Math.min(HISTORY_PAGE, maxBars - total)
        const bars = await feed.getBars({ ...request, ...asked.extra, end: first - 1, limit })
        if (detached) break
        older(asked.note())
        if (bars.length === 0) {
          drained = true
          break
        }
        chunks.push(bars)
        total += bars.length
        first = bars[0].time
      }
    } catch (error: unknown) {
      if (!detached) report({ loadingHistory: false, message: errorText(error) })
      throw error
    } finally {
      const older = chunks.reverse().flat()
      if (!detached && older.length > 0) {
        const added = series.prependData(older)
        if (added > 0) {
          firstTime = Math.min(firstTime, older[0].time)
          count += added
        }
      }
    }
    report({ loadingHistory: false, ...(drained ? { exhausted: true } : {}) })
    if (firstTime <= time) return 'covered'
    return capped ? 'capped' : 'exhausted'
  }

  const loadUntil: DatafeedHandle['loadUntil'] = async (time, { maxBars = HISTORY_MAX_BARS } = {}) => {
    await initialLoad
    while (busy) await busy
    if (detached || status.state !== 'ready') return 'exhausted'
    if (firstTime <= time) return 'covered'
    return hold(loadBack(time, maxBars))
  }

  return {
    detach() {
      detached = true
      abort.abort()
      unsubscribe()
      stopRange()
    },
    loadUntil,
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))
