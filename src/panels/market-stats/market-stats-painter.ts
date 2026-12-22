// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type Bar, type Trade } from '@katanaview/chart'
import { INTERVAL, WINDOW, bucketsAt, hasBuyVolume, mergeBar } from '../kit/paint/bar-flow'
import { bandSides, levelsOf, type BandSides } from '../kit/paint/book-band'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { statsIndex } from '../kit/table/stats-chart'
import { drawMarketStats, type MarketPalette } from './market-stats-draw'
import {
  SPARK_MS,
  SPARK_POINTS,
  TPS_WINDOW_MS,
  addTrades,
  depthPoints,
  flowKnown,
  flowPoints,
  pruneCells,
  sparkRange,
  tradesPerSecond,
  type FlowCell,
} from './market-stats-model'

// 市场统计在画图 Worker 里的那一半。先订实时的逐笔、盘口、30 分钟 K 线，再拉：
// - 最近 15 分钟的逐笔：每 10 秒一格的笔数与主动买卖成交额（TPS 与成交流的小折线）；
// - 最近 15 分钟每个 10 秒格界的盘口（深度的小折线），之后每到一个格界从实时盘口采一本；
// - 最近 24 小时的 30 分钟 K 线（成交流的 24 小时累计，跟成交量统计同一份算法）。
// 拉回来之前到的实时逐笔、K 线先攒着（K 线按开盘时间并、逐笔只留 15 分钟以内的，一直拉不到也不会越攒越多）。
// 逐笔进来一律过 fresh()：历史与订阅会重叠（历史拉到的最后几笔，订阅可能稍后再推一次），比进过的最后一刻早的、
// 同一毫秒里见过的跳过（跟 Bid/Ask Tape 一样）。三样有一样拉不到就全部作废、过 10 秒重拉。
// 深度的格界采样从一开始就做（盘口先订了），拉历史期间跨过的格界不会空着。
// 头部与两段标题的读数（DOM）拉完了才回报，每半秒算一次；指着图时换成那一格的，跟着指针换。

export const MARKET_STATS_PAINTER = 'marketStats'
export const RETRY_MS = 10_000
const READOUT_MS = 500
/** 15 分钟的逐笔最多拉多少笔：BTC 永续每秒几十笔，15 分钟几万笔。拉满了就说明更早的没拉全，那几格不画。 */
export const TRADES_LIMIT = 200_000

/** 主线程算好的画法参数：颜色，与向数据源要盘口历史时的档宽、每侧档数（只在要历史时读）。 */
export type MarketStatsView = { palette: MarketPalette; group: number; depth: number }

/** 头部与两段标题的读数。 */
export type MarketReadout = {
  /** 指着的那一格的格末（深度是这一刻的盘口，TPS、成交流是这一格 10 秒的）；null：没指着，读数是现在的。 */
  time: number | null
  price: number | null
  tps: number | null
  depth: BandSides | null
  /** 成交流：没指着时是最近 24 小时累计，指着时是那 10 秒的。 */
  flow: { buy: number; sell: number } | null
}

/** 回报给主线程。state：loading 在拉；ready 有数；error 没拉到（message 说明，过 10 秒重拉）。 */
export type MarketStatsStatus = {
  type: 'status'
  state: 'loading' | 'ready' | 'error'
  message?: string
  readout: MarketReadout
}

const EMPTY: MarketReadout = { time: null, price: null, tps: null, depth: null, flow: null }

export function createMarketStatsPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as MarketStatsView
  let size = initialSize
  const book = new OrderBook()
  /** 每个 10 秒格界那一刻的深度。 */
  const samples = new Map<number, BandSides>()
  const cells = new Map<number, FlowCell>()
  /** 最近 10 秒的成交时刻（升序），算 TPS。 */
  let times: number[] = []
  /** 这一刻之前的格没拉全，不画。 */
  let known = Infinity
  let price: number | null = null
  let bars: Bar[] = []
  /** 拉回来之前到的实时逐笔、K 线；拉完了是 null。 */
  let queuedTrades: Trade[] | null = []
  let queuedBars: Bar[] | null = []
  let sampled = -Infinity
  let hover: number | null = null
  let request = new AbortController()
  let retry: ReturnType<typeof setTimeout> | undefined
  let status: MarketStatsStatus = { type: 'status', state: 'loading', readout: EMPTY }
  const report = (patch: Partial<MarketStatsStatus>) => {
    const next = { ...status, ...patch }
    if (JSON.stringify(next) === JSON.stringify(status)) return
    status = next
    env.report(status)
  }

  const live = () => (book.time === null ? null : bandSides(levelsOf(book.bids), levelsOf(book.asks)))

  let lastTime = -Infinity
  let lastIds = new Set<string>()
  const fresh = (trades: readonly Trade[]) =>
    trades.filter((trade) => {
      if (trade.time < lastTime || (trade.time === lastTime && lastIds.has(trade.id))) return false
      if (trade.time > lastTime) {
        lastTime = trade.time
        lastIds = new Set()
      }
      lastIds.add(trade.id)
      return true
    })

  const takeTrades = (incoming: readonly Trade[]) => {
    const batch = fresh(incoming)
    if (batch.length === 0) return
    addTrades(cells, batch)
    price = batch[batch.length - 1].price
    const now = env.now()
    times = [
      ...times.filter((time) => time > now - TPS_WINDOW_MS),
      ...batch.filter((trade) => trade.time > now - TPS_WINDOW_MS).map((trade) => trade.time),
    ]
    // 晚到的成交落进了已经走完、画在图上的格：重画，不等下一个格界。
    if (status.state === 'ready' && batch[0].time < Math.floor(now / SPARK_MS) * SPARK_MS) env.invalidate()
  }

  function readout(): MarketReadout {
    const now = env.now()
    if (hover !== null) {
      const { first } = sparkRange(now)
      const flow = flowPoints(cells, now, known)[hover]
      return {
        time: first + (hover + 1) * SPARK_MS,
        price,
        tps: flow ? flow.count / (SPARK_MS / 1000) : null,
        depth: depthPoints(samples, now)[hover],
        flow: flow && flowKnown(flow) ? { buy: flow.buy, sell: flow.sell } : null,
      }
    }
    // 数据源的 K 线没有主动买量就分不出买卖：成交流写「—」，不把全部算成卖（成交量统计也是这样）。
    const day = bars.length && hasBuyVolume(bars) ? bucketsAt(bars, now, WINDOW) : null
    return {
      time: null,
      price,
      tps: tradesPerSecond(times, now),
      depth: live(),
      flow: day
        ? {
            buy: day.reduce((sum, bucket) => sum + bucket.buy, 0),
            sell: day.reduce((sum, bucket) => sum + bucket.sell, 0),
          }
        : null,
    }
  }
  /** 拉完了才回报读数：拉的时候成交还攒着没进来，算出来的 TPS 是假的 0。 */
  const update = () => {
    if (status.state === 'ready') report({ readout: readout() })
  }

  const stopDepth = env.feed.subscribeDepth!({ symbol: env.symbol }, (change) => book.apply(change))
  const stopTrades = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => {
    if (queuedTrades) queuedTrades.push(...batch)
    else takeTrades(batch)
  })
  const stopBars = env.feed.subscribeBars({ symbol: env.symbol, interval: INTERVAL }, (bar) => {
    if (queuedBars) queuedBars = mergeBar(queuedBars, bar, WINDOW)
    else bars = mergeBar(bars, bar, WINDOW)
  })

  function load() {
    request.abort()
    clearTimeout(retry)
    const controller = (request = new AbortController())
    const { signal } = controller
    const now = env.now()
    const { first, last } = sparkRange(now)
    if (queuedTrades) queuedTrades = queuedTrades.filter((trade) => trade.time >= first)
    report({ state: 'loading', message: undefined })
    Promise.all([
      env.feed.getTrades!({ symbol: env.symbol, start: first, end: now, limit: TRADES_LIMIT, signal }),
      env.feed.getDepthHistory!({
        symbol: env.symbol,
        start: first + SPARK_MS,
        end: last + SPARK_MS,
        step: SPARK_MS,
        group: view.group,
        depth: view.depth,
        signal,
      }),
      env.feed.getBars({ symbol: env.symbol, interval: INTERVAL, limit: WINDOW, signal }),
    ])
      .then(([history, books, recent]) => {
        if (signal.aborted) return
        cells.clear()
        times = []
        lastTime = -Infinity
        lastIds = new Set()
        // 拉满了：数据源给的是最近的 limit 笔，最早那一笔所在的格不全，它和更早的格不画。
        // （数据源自己在服务端少给、又不说的，这里看不出来。）
        known = history.length >= TRADES_LIMIT ? Math.floor(history[0].time / SPARK_MS) * SPARK_MS + SPARK_MS : first
        takeTrades(history)
        takeTrades(queuedTrades ?? [])
        queuedTrades = null
        // 历史要的那一段用历史的；拉的时候跨过格界、从实时盘口采到的留着。
        for (const time of samples.keys()) if (time <= last + SPARK_MS) samples.delete(time)
        for (const snapshot of books) {
          const sides = bandSides(snapshot.bids, snapshot.asks)
          if (sides) samples.set(snapshot.time, sides)
        }
        sampled = Math.max(sampled, last + SPARK_MS)
        bars = recent.slice(-WINDOW)
        for (const bar of queuedBars ?? []) bars = mergeBar(bars, bar, WINDOW)
        queuedBars = null
        report({ state: 'ready', readout: readout() })
        env.invalidate()
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        // 另外两样（逐笔可能有几十万笔）也不要了，别白拉 10 秒。
        controller.abort()
        report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
        retry = setTimeout(load, RETRY_MS)
      })
  }
  load()

  const timer = setInterval(() => {
    const now = env.now()
    const boundary = Math.floor(now / SPARK_MS) * SPARK_MS
    if (boundary > sampled) {
      const sides = live()
      if (sides) samples.set(boundary, sides)
      sampled = boundary
      const { first } = sparkRange(now)
      pruneCells(cells, first)
      pruneCells(samples, first)
      env.invalidate()
    }
    update()
  }, READOUT_MS)

  return {
    view(next) {
      const previous = view
      view = next as MarketStatsView
      // 档宽变了（打开时还不知道价格，按最小价位要的历史只覆盖最优价附近一小段）：深度的历史重新要。
      if (view.group !== previous.group || view.depth !== previous.depth) load()
      env.invalidate()
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type !== 'pointer') return
      const next = input.phase === 'leave' ? null : statsIndex(input.x, size.width, SPARK_POINTS)
      if (next === hover) return
      hover = next
      update()
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const now = env.now()
      const ready = status.state === 'ready'
      const flow = ready ? flowPoints(cells, now, known) : []
      const depth = ready ? depthPoints(samples, now) : []
      drawMarketStats(
        g,
        {
          tps: flow.map((cell) => (cell ? cell.count / (SPARK_MS / 1000) : null)),
          bid: depth.map((sides) => sides?.bid ?? null),
          ask: depth.map((sides) => sides?.ask ?? null),
          buy: flow.map((cell) => (cell && flowKnown(cell) ? cell.buy : null)),
          sell: flow.map((cell) => (cell && flowKnown(cell) ? cell.sell : null)),
        },
        { width: size.width, height: size.height, palette: view.palette, hover },
      )
    },
    dispose() {
      request.abort()
      stopDepth()
      stopTrades()
      stopBars()
      clearInterval(timer)
      clearTimeout(retry)
    },
  }
}
