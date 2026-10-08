import { OrderBook, type Bar, type Trade } from '@katanaview/chart'
import { INTERVAL, WINDOW, bucketsAt, mergeBar } from '../kit/bar-flow'
import { bandSides, levelsOf, type BandSides } from '../kit/book-band'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { statsIndex } from '../kit/stats-chart'
import { drawMarketStats, type MarketPalette } from './market-stats-draw'
import {
  SPARK_MS, SPARK_POINTS, TPS_WINDOW_MS, addTrades, depthPoints, flowPoints, pruneCells, sparkRange, tradesPerSecond, type FlowCell,
} from './market-stats-model'

// 市场统计在画图 Worker 里的那一半。先订实时的逐笔、盘口、30 分钟 K 线，再拉：
// - 最近 15 分钟的逐笔：每 10 秒一格的笔数与主动买卖成交额（TPS 与成交流的小折线）；
// - 最近 15 分钟每个 10 秒格界的盘口（深度的小折线），之后每到一个格界从实时盘口采一本；
// - 最近 24 小时的 30 分钟 K 线（成交流的 24 小时累计，跟成交量统计同一份算法）。
// 拉回来之前到的实时逐笔、K 线先攒着，按 id、开盘时间去重并进来，不漏不重。三样有一样拉不到就过 10 秒全部重拉。
// 头部与两段标题的读数（DOM）每半秒算一次回报给主线程；指着图时换成那一格的，跟着指针换。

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
export type MarketStatsStatus = { type: 'status'; state: 'loading' | 'ready' | 'error'; message?: string; readout: MarketReadout }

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

  const takeTrades = (batch: readonly Trade[]) => {
    if (batch.length === 0) return
    addTrades(cells, batch)
    price = batch[batch.length - 1].price
    const now = Date.now()
    times = [...times.filter((time) => time > now - TPS_WINDOW_MS), ...batch.filter((trade) => trade.time > now - TPS_WINDOW_MS).map((trade) => trade.time)]
  }

  function readout(): MarketReadout {
    const now = Date.now()
    if (hover !== null) {
      const { first } = sparkRange(now)
      const flow = flowPoints(cells, now, known)[hover]
      return {
        time: first + (hover + 1) * SPARK_MS, price,
        tps: flow ? flow.count / (SPARK_MS / 1000) : null,
        depth: depthPoints(samples, now)[hover],
        flow: flow ? { buy: flow.buy, sell: flow.sell } : null,
      }
    }
    const day = bucketsAt(bars, now, WINDOW)
    return {
      time: null, price, tps: tradesPerSecond(times, now), depth: live(),
      flow: bars.length ? { buy: day.reduce((sum, bucket) => sum + bucket.buy, 0), sell: day.reduce((sum, bucket) => sum + bucket.sell, 0) } : null,
    }
  }
  const update = () => { if (status.state !== 'loading' || hover !== null) report({ readout: readout() }) }

  const stopDepth = env.feed.subscribeDepth!({ symbol: env.symbol }, (change) => book.apply(change))
  const stopTrades = env.feed.subscribeTrades!({ symbol: env.symbol }, (batch) => {
    if (queuedTrades) queuedTrades.push(...batch)
    else takeTrades(batch)
  })
  const stopBars = env.feed.subscribeBars({ symbol: env.symbol, interval: INTERVAL }, (bar) => {
    if (queuedBars) queuedBars.push(bar)
    else bars = mergeBar(bars, bar, WINDOW)
  })

  function load() {
    request.abort()
    clearTimeout(retry)
    const controller = request = new AbortController()
    const { signal } = controller
    const now = Date.now()
    const { first, last } = sparkRange(now)
    report({ state: 'loading', message: undefined })
    Promise.all([
      env.feed.getTrades!({ symbol: env.symbol, start: first, end: now, limit: TRADES_LIMIT, signal }),
      env.feed.getDepthHistory!({ symbol: env.symbol, start: first + SPARK_MS, end: last + SPARK_MS, step: SPARK_MS, group: view.group, depth: view.depth, signal }),
      env.feed.getBars({ symbol: env.symbol, interval: INTERVAL, limit: WINDOW, signal }),
    ]).then(([history, books, recent]) => {
      if (signal.aborted) return
      cells.clear()
      times = []
      known = history.length >= TRADES_LIMIT ? Math.floor(history[0].time / SPARK_MS) * SPARK_MS + SPARK_MS : first
      takeTrades(history)
      const seen = new Set(history.map((trade) => trade.id))
      takeTrades((queuedTrades ?? []).filter((trade) => !seen.has(trade.id)))
      queuedTrades = null
      samples.clear()
      for (const snapshot of books) {
        const sides = bandSides(snapshot.bids, snapshot.asks)
        if (sides) samples.set(snapshot.time, sides)
      }
      sampled = last + SPARK_MS
      bars = recent.slice(-WINDOW)
      for (const bar of queuedBars ?? []) bars = mergeBar(bars, bar, WINDOW)
      queuedBars = null
      report({ state: 'ready', readout: readout() })
      env.invalidate()
    }).catch((error: unknown) => {
      if (signal.aborted) return
      report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
      retry = setTimeout(load, RETRY_MS)
    })
  }
  load()

  // 每到一个 10 秒格界从实时盘口采一本；丢掉 15 分钟之前的格；回报读数。
  const timer = setInterval(() => {
    const now = Date.now()
    const boundary = Math.floor(now / SPARK_MS) * SPARK_MS
    if (status.state === 'ready' && boundary > sampled) {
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
      view = next as MarketStatsView
      env.invalidate()
    },
    resize(next) { size = next },
    input(input: PaintInput) {
      if (input.type !== 'pointer') return
      const next = input.phase === 'leave' ? null : statsIndex(input.x, size.width, SPARK_POINTS)
      if (next === hover) return
      hover = next
      report({ readout: readout() })
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const now = Date.now()
      const ready = status.state === 'ready'
      const flow = ready ? flowPoints(cells, now, known) : []
      const depth = ready ? depthPoints(samples, now) : []
      drawMarketStats(g, {
        tps: flow.map((cell) => (cell ? cell.count / (SPARK_MS / 1000) : null)),
        bid: depth.map((sides) => sides?.bid ?? null),
        ask: depth.map((sides) => sides?.ask ?? null),
        buy: flow.map((cell) => cell?.buy ?? null),
        sell: flow.map((cell) => cell?.sell ?? null),
      }, { width: size.width, height: size.height, palette: view.palette, hover })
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
