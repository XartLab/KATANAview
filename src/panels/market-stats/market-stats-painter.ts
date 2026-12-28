// SPDX-License-Identifier: AGPL-3.0-only
import { OrderBook, type Bar, type Trade } from '@katanaview/chart'
import { INTERVAL, WINDOW, bucketsAt, hasBuyVolume, mergeBar } from '../kit/paint/bar-flow'
import { BAND, bandReach, bandSides, levelsOf, type BandSides } from '../kit/paint/book-band'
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
// - 最近 24 小时的 30 分钟 K 线（成交流的 24 小时累计，跟成交量统计同一份算法）；K 线不带主动买量、但数据源存着逐笔的（#1786），
//   等逐笔盖满 24 小时，用按价位的汇总算。
// 拉回来之前到的实时逐笔、K 线先攒着（K 线按开盘时间并、逐笔只留 15 分钟以内的，一直拉不到也不会越攒越多）。
// 逐笔进来一律过 fresh()：历史与订阅会重叠（历史拉到的最后几笔，订阅可能稍后再推一次），比进过的最后一刻早的、
// 同一毫秒里见过的跳过（跟 Bid/Ask Tape 一样）。三样有一样拉不到就全部作废、过 10 秒重拉。
// 深度的格界采样从一开始就做（盘口先订了），拉历史期间跨过的格界不会空着。
// 头部与两段标题的读数（DOM）拉完了才回报，每半秒算一次；指着图时换成那一格的，跟着指针换。

export const MARKET_STATS_PAINTER = 'marketStats'
export const RETRY_MS = 10_000
const READOUT_MS = 500
/** 存着的逐笔还在往回补时，隔多久再要一次更早的（同足迹图的 FILL_POLL_MS）。 */
const REFILL_MS = 3_000
/** 24 小时成交流从按价位的汇总算时，多久重算一次：中间到的实时成交照加，多算进来的最多一分钟（千分之一）。 */
const FLOW_MS = 60_000
const DAY = 86_400_000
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
  /** 实时订单簿实际够到离中间价多远（0.025 是 2.5%）：交易所给的档数有限时不到 2.5%。 */
  reach: number
  /** 24 小时成交流要的逐笔还差着：已经补到哪一刻（毫秒）；不差是 null。 */
  flowSince: number | null
}

/** 从这一刻起才有成交的话，第一个整格的开头。 */
const cellAfter = (time: number) => Math.ceil(time / SPARK_MS) * SPARK_MS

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
  /** 从存着的逐笔算的 24 小时成交流（K 线不带主动买量的数据源用），at 是汇总到的那一刻。 */
  let day: { buy: number; sell: number } | null = null
  let refill: ReturnType<typeof setTimeout> | undefined
  let flowTimer: ReturnType<typeof setTimeout> | undefined
  let request = new AbortController()
  let retry: ReturnType<typeof setTimeout> | undefined
  let status: MarketStatsStatus = { type: 'status', state: 'loading', readout: EMPTY, reach: BAND, flowSince: null }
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
    if (day && status.state === 'ready')
      for (const trade of batch) {
        if (trade.side === 'buy') day.buy += trade.price * trade.amount
        if (trade.side === 'sell') day.sell += trade.price * trade.amount
      }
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
    // 数据源的 K 线没有主动买量就分不出买卖：有存着的逐笔就用它算的（day），没有写「—」，不把全部算成卖（成交量统计也是这样）。
    const buckets = bars.length && hasBuyVolume(bars) ? bucketsAt(bars, now, WINDOW) : null
    return {
      time: null,
      price,
      tps: tradesPerSecond(times, now),
      depth: live(),
      flow: buckets
        ? {
            buy: buckets.reduce((sum, bucket) => sum + bucket.buy, 0),
            sell: buckets.reduce((sum, bucket) => sum + bucket.sell, 0),
          }
        : day && { ...day },
    }
  }
  /** 拉完了才回报读数：拉的时候成交还攒着没进来，算出来的 TPS 是假的 0。 */
  const update = () => {
    if (status.state === 'ready') report({ readout: readout(), reach: bandReach(book.bids, book.asks) })
  }

  const stopDepth = env.feed.subscribeDepth!({ symbol: env.symbol }, (change) => book.apply(change))
  let dropped = false
  const stopTrades = env.feed.subscribeTrades!(
    { symbol: env.symbol },
    (batch) => {
      if (queuedTrades) queuedTrades.push(...batch)
      else takeTrades(batch)
    },
    (up) => {
      if (up && dropped) void rejoin(request.signal)
      dropped = !up
    },
  )
  const stopBars = env.feed.subscribeBars({ symbol: env.symbol, interval: INTERVAL }, (bar) => {
    if (queuedBars) queuedBars = mergeBar(queuedBars, bar, WINDOW)
    else bars = mergeBar(bars, bar, WINDOW)
  })

  function load() {
    request.abort()
    clearTimeout(retry)
    clearTimeout(refill)
    clearTimeout(flowTimer)
    const controller = (request = new AbortController())
    const { signal } = controller
    const now = env.now()
    const { first, last } = sparkRange(now)
    if (queuedTrades) queuedTrades = queuedTrades.filter((trade) => trade.time >= first)
    report({ state: 'loading', message: undefined })
    // 存着的逐笔还没补满这 15 分钟：先要有的那一段，更早的补上了再要（不逼着数据源当场去取，刚重启、一笔还没到时也是）。
    const covered = async () => {
      const found = await env.feed.getTradeCoverage!({ symbol: env.symbol, start: first, end: now, signal })
      return found && found.from > first ? found : null
    }
    const recent = async () => {
      const partial = env.feed.getTradeCoverage ? await covered() : null
      const start = partial ? cellAfter(partial.from) : first
      const trades =
        start > now
          ? []
          : await env.feed.getTrades!({ symbol: env.symbol, start, end: now, limit: TRADES_LIMIT, signal })
      return { trades, start, filling: partial?.rest === 'filling' }
    }
    Promise.all([
      recent(),
      // 数据源没有历史订单簿：深度的小折线从打开这个面板起，由实时订单簿一格一格攒。
      env.feed.getDepthHistory?.({
        symbol: env.symbol,
        start: first + SPARK_MS,
        end: last + SPARK_MS,
        step: SPARK_MS,
        group: view.group,
        depth: view.depth,
        signal,
      }) ?? null,
      env.feed.getBars({ symbol: env.symbol, interval: INTERVAL, limit: WINDOW, signal }),
    ])
      .then(([{ trades: history, start, filling }, books, recentBars]) => {
        if (signal.aborted) return
        cells.clear()
        times = []
        lastTime = -Infinity
        lastIds = new Set()
        // 拉满了：数据源给的是最近的 limit 笔，最早那一笔所在的格不全，它和更早的格不画。
        // （数据源自己在服务端少给、又不说的，这里看不出来。）
        known = history.length >= TRADES_LIMIT ? Math.floor(history[0].time / SPARK_MS) * SPARK_MS + SPARK_MS : start
        takeTrades(history)
        takeTrades(queuedTrades ?? [])
        queuedTrades = null
        // 历史要的那一段用历史的；拉的时候跨过格界、从实时盘口采到的留着。
        if (books) for (const time of samples.keys()) if (time <= last + SPARK_MS) samples.delete(time)
        for (const snapshot of books ?? []) {
          const sides = bandSides(snapshot.bids, snapshot.asks)
          if (sides) samples.set(snapshot.time, sides)
        }
        if (books) sampled = Math.max(sampled, last + SPARK_MS)
        bars = recentBars.slice(-WINDOW)
        for (const bar of queuedBars ?? []) bars = mergeBar(bars, bar, WINDOW)
        queuedBars = null
        report({ state: 'ready', readout: readout() })
        env.invalidate()
        if (filling) refill = setTimeout(() => void fillOlder(signal), REFILL_MS)
        if (!hasBuyVolume(bars)) void loadDay(signal)
      })
      .catch((error: unknown) => {
        if (signal.aborted) return
        // 另外两样（逐笔可能有几十万笔）也不要了，别白拉 10 秒。
        controller.abort()
        report({ state: 'error', message: error instanceof Error ? error.message : String(error) })
        retry = setTimeout(load, RETRY_MS)
      })
  }

  /** 断线重连上了：断着的那段由数据源的存档去补，不推过来。在存的品种把现在以前的格当没拉全，补上多少画多少。 */
  async function rejoin(signal: AbortSignal) {
    if (status.state !== 'ready') return
    const now = env.now()
    const range = { symbol: env.symbol, start: sparkRange(now).first, end: now, signal }
    const found = await env.feed.getTradeCoverage?.(range).catch(() => null)
    if (signal.aborted || !found) return
    known = Math.max(known, cellAfter(now))
    env.invalidate()
    clearTimeout(refill)
    // 等正在走的这一格走完再取：取的时候还在来的成交不会漏掉、也不会算两遍。
    refill = setTimeout(() => void fillOlder(signal), known - now + 1000)
  }

  /** 15 分钟里更早的那几格：存着的逐笔补上多少就补画多少。 */
  async function fillOlder(signal: AbortSignal) {
    try {
      const { first } = sparkRange(env.now())
      if (known <= first) return
      const range = { symbol: env.symbol, start: first, end: known - 1, signal }
      const found = await env.feed.getTradeCoverage!(range)
      if (signal.aborted || !found) return
      const start = found.from <= first ? first : cellAfter(found.from)
      if (start < known) {
        const trades = await env.feed.getTrades!({ ...range, start, limit: TRADES_LIMIT })
        if (signal.aborted) return
        // 这几格里可能有实时晚到的几笔，存着的是全的，以它为准。
        for (const time of cells.keys()) if (time >= start && time < known) cells.delete(time)
        addTrades(cells, trades)
        known = start
        env.invalidate()
      }
      if (found.rest !== 'filling') return
    } catch {
      if (signal.aborted) return
    }
    refill = setTimeout(() => void fillOlder(signal), REFILL_MS)
  }

  /** 24 小时成交流：逐笔盖满 24 小时才算，差着就说补到了哪儿（不拿一段冒充一天）。 */
  async function loadDay(signal: AbortSignal) {
    const { getTradeCoverage, getVolumeAtPrice } = env.feed
    if (!getTradeCoverage || !getVolumeAtPrice) return
    const now = env.now()
    const range = { symbol: env.symbol, start: now - DAY, end: now, signal }
    try {
      const found = await getTradeCoverage(range)
      if (signal.aborted || !found) return
      if (found.rest === 'complete' && found.gaps.length === 0) {
        const rows = await getVolumeAtPrice(range)
        // 汇总时可能发现存着的坏了一段：不全就下一轮再算。
        const after = await getTradeCoverage(range)
        if (signal.aborted) return
        if (after?.rest !== 'complete') throw new Error('incomplete')
        day = { buy: 0, sell: 0 }
        for (const row of rows) {
          day.buy += row.price * row.buyVolume
          day.sell += row.price * row.sellVolume
        }
        report({ flowSince: null })
      } else {
        day = null
        report({ flowSince: Math.min(found.from, now) })
      }
      update()
    } catch {
      if (signal.aborted) return
    }
    flowTimer = setTimeout(() => void loadDay(signal), FLOW_MS)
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
      clearTimeout(refill)
      clearTimeout(flowTimer)
    },
  }
}
