import { HeatGrid, OrderBook, heatLut, type DepthSnapshot, type Trade } from '@katanaview/chart'
import { HeatmapLayer } from '@katanaview/chart/gpu'
import type { PaintInput, PaintRegion, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { TradeLog, bookColumn, clusterTrades, ladderWindow, volumeBins } from './heatmap-data'
import { TIME_AXIS_HEIGHT, drawOverlay, priceAxisWidth, type DepthBar, type QuoteStep, type VolumeBar } from './heatmap-draw'
import { HEATMAP_LIVE, type HeatmapStatus, type HeatmapView } from './heatmap-view'
import { DRAG_THRESHOLD, followPrice, goLive, initialViewport, panPrice, panTime, stretchPrice, visibleWindow, zoomPrice, zoomTime } from './heatmap-viewport'
import { paletteById } from './palettes'

// 热力图在画图 Worker 里的那一半（ATAS Heatmap 的 2D 模式）：订盘口与逐笔、补历史、记视图状态，
// 热力与气泡交给共用 GPU 舞台上自己那一层，坐标轴、买一卖一、盘口条、成交量、十字线画在自己的文字层上。
// - 实时 100ms 一列（细格子，留约 5 分钟）；同时每秒并一列、每档取最大量（粗格子，留约 34 分钟），打开时补的 15 分钟历史
//   也是 1 秒一列（照 OpenMarket 的盘口历史，见 #32 决定 3）。一个像素盖住不超过 4 列细格子时细格子盖在粗格子上
//   （GPU 在像素盖住的列里取最大量），再缩小只看粗的。
// - 颜色上下限：可见区域里非空格子的百分位（Cut-off Lower / Upper %），每 250ms 重算一次、按时间平滑约 0.5 秒（免得画面闪）；
//   平滑只在本来就要画的帧上推进（实时每 100ms 一帧），不为它另外要帧。

/** 实时一列多长、历史一列多长（毫秒）。 */
const LIVE_COLUMN_MS = 100
const HISTORY_COLUMN_MS = 1_000
/** 细格子留几块瓦片（128 列一块：约 5 分钟）、粗格子留几块（约 34 分钟）。 */
const LIVE_TILES = 24
const HISTORY_TILES = 16
/** 打开时补多久的盘口与成交。 */
const HISTORY_MS = 15 * 60_000
/** 补历史时每侧要几个桶（跟瓦片覆盖的范围一样：中间档上下各 128 档）。 */
const HISTORY_DEPTH = 128
const HISTORY_TRADES = 50_000
const TRADE_CAPACITY = 200_000
/** 颜色上下限多久重算一次、平滑的时间常数（约 0.5 秒到位）。 */
const CUTOFF_EVERY_MS = 250
const CUTOFF_TAU = 170
/** 成交量一桶至少几像素。 */
const VOLUME_BIN_PX = 3
/** 气泡聚合窗：Clustering 每 1.0 是 10 像素宽的时间。 */
const CLUSTER_PX = 10
/** 一个像素最多盖住几列细格子还画细格子（GPU 那边一个像素最多看 4 列）。 */
const LIVE_COLUMNS_PER_PIXEL = 4

type Drag = { x: number; y: number; startX: number; mode: 'plot' | 'axis'; timing: boolean }

export function createHeatmapPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as HeatmapView
  let size = initialSize
  let region: PaintRegion | null = null
  let viewport = initialViewport()
  let palette = view.palette
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(paletteById(palette).stops))
  env.gpu.add(layer)

  const book = new OrderBook()
  let live = new HeatGrid(LIVE_COLUMN_MS, LIVE_TILES)
  let history = new HeatGrid(HISTORY_COLUMN_MS, HISTORY_TILES)
  const trades = new TradeLog(TRADE_CAPACITY)
  /** 最近一次采样的那一本（按档位归并过）：盘口条与价格跟随用。 */
  let latest: ReturnType<typeof bookColumn> | null = null
  const cut = { lower: 0, upper: 1, targetLower: 0, targetUpper: 1, at: -Infinity, seeded: false }
  let lastDraw = 0
  let crosshair: { x: number; y: number } | null = null
  let drag: Drag | null = null
  let plot = { width: 0, height: 0, axis: 0 }
  let placed = ''

  const status: HeatmapStatus = { ready: false, live: false, following: true, span: viewport.span, pxPerLevel: viewport.pxPerLevel, history: 'loading', gpuError: null }
  const report = (patch: Partial<HeatmapStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof HeatmapStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }

  const stopDepth = env.feed.subscribeDepth!({ symbol: env.symbol }, (update) => {
    book.apply(update)
    if (book.time !== null) report({ ready: true })
  }, (connected) => report({ live: connected }))
  // 先订再拉：历史回来之前到的实时成交按 id 去重并进来，不重不漏。
  const stopTrades = env.feed.subscribeTrades?.({ symbol: env.symbol }, (batch) => { if (trades.add(batch)) env.invalidate() }) ?? (() => {})

  /** 每 100ms 把盘口记进当前这一列（细格子整列换、粗格子每档取较大的）。 */
  const sampler = setInterval(() => {
    if (book.time === null) return
    const column = bookColumn(book.bids, book.asks, view.tick, view.step)
    const mid = midOf(column.bid, column.ask)
    if (mid === null) return
    latest = column
    const now = Date.now()
    live.write(live.columnOf(now), column.levels, column.bid, column.ask, mid)
    history.write(history.columnOf(now), column.levels, column.bid, column.ask, mid, true)
    env.invalidate()
  }, LIVE_COLUMN_MS)

  let loading = new AbortController()
  const loadHistory = () => {
    loading.abort()
    loading = new AbortController()
    const { signal } = loading
    const end = Date.now()
    const start = Math.floor((end - HISTORY_MS) / HISTORY_COLUMN_MS) * HISTORY_COLUMN_MS
    const levelPrice = view.tick * view.step
    if (env.feed.getDepthHistory) {
      report({ history: 'loading' })
      env.feed.getDepthHistory({ symbol: env.symbol, start, end, step: HISTORY_COLUMN_MS, group: levelPrice, depth: HISTORY_DEPTH, signal })
        .then((books) => {
          if (signal.aborted) return
          for (const snapshot of books) writeSnapshot(history, snapshot, levelPrice)
          report({ history: 'ready' })
          env.invalidate()
        }, () => { if (!signal.aborted) report({ history: 'error' }) })
    } else {
      report({ history: 'none' })
    }
    env.feed.getTrades?.({ symbol: env.symbol, start, end, limit: HISTORY_TRADES, signal })
      .then((past) => { if (!signal.aborted && trades.add(past)) env.invalidate() }, () => {})
  }
  loadHistory()

  const now = () => Date.now()

  return {
    view(next) {
      const before = view
      view = next as HeatmapView
      if (view.palette !== palette) {
        palette = view.palette
        layer.setPalette(heatLut(paletteById(palette).stops))
      }
      if (view.tick !== before.tick || view.step !== before.step) {
        // 换了档位：格子按档存，作废重建；成交存的是原始价格，不用重拉。
        live = new HeatGrid(LIVE_COLUMN_MS, LIVE_TILES)
        history = new HeatGrid(HISTORY_COLUMN_MS, HISTORY_TILES)
        latest = null
        viewport = { ...viewport, center: null }
        cut.seeded = false
        loadHistory()
      }
    },
    resize(next) { size = next },
    region(next) { region = next },
    visible(shown) { env.gpu.setVisible(layer, shown) },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === HEATMAP_LIVE) viewport = goLive(viewport)
      } else if (input.type === 'wheel') {
        if (input.x === undefined) return
        viewport = input.x > plot.width ? zoomPrice(viewport, input.deltaY) : zoomTime(viewport, input.deltaY, input.x, now(), plot.width)
      } else if (input.type === 'dblclick') {
        // 双击热力区回到实时；双击价格轴没反应（照 ATAS Web）。
        if (input.x <= plot.width && input.y <= plot.height) viewport = goLive(viewport)
      } else {
        crosshair = input.phase === 'leave' ? null : { x: input.x, y: input.y }
        if (input.phase === 'down') {
          drag = { x: input.x, y: input.y, startX: input.x, mode: input.x > plot.width ? 'axis' : 'plot', timing: false }
        } else if (input.phase === 'up') {
          drag = null
        } else if (input.phase === 'move' && drag) {
          const dy = input.y - drag.y
          if (drag.mode === 'axis') {
            viewport = stretchPrice(viewport, dy)
          } else {
            // 横向位移过了门槛才拖时间（这时退出跟随），之前只改价格。
            if (drag.timing) viewport = panTime(viewport, input.x - drag.x, now(), plot.width)
            else if (Math.abs(input.x - drag.startX) >= DRAG_THRESHOLD) {
              drag.timing = true
              viewport = panTime(viewport, input.x - drag.startX, now(), plot.width)
            }
            if (dy !== 0) viewport = panPrice(viewport, dy)
          }
          drag.x = input.x
          drag.y = input.y
        }
      }
      report({ following: viewport.following, span: viewport.span, pxPerLevel: viewport.pxPerLevel })
      env.invalidate()
    },
    draw() {
      if (size.width === 0 || size.height === 0) return
      const time = now()
      const dt = lastDraw ? time - lastDraw : 0
      lastDraw = time
      report({ gpuError: env.gpu.error() })
      const g = env.canvas.getContext('2d')!
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const levelPrice = view.tick * view.step
      const middle = viewport.center ?? midOf(latest?.bid ?? null, latest?.ask ?? null) ?? 0
      const axis = priceAxisWidth(g, view.font, (Math.abs(middle) * levelPrice * 10).toFixed(view.decimals))
      plot = { width: Math.max(0, size.width - axis), height: Math.max(0, size.height - TIME_AXIS_HEIGHT), axis }

      const mid = latest ? midOf(latest.bid, latest.ask) : null
      if (mid !== null) {
        const next = followPrice(viewport, mid, plot.height, dt)
        if (next !== viewport) {
          viewport = next
          env.invalidate()
        }
      }
      if (viewport.center === null || plot.width <= 0 || plot.height <= 0) {
        g.clearRect(0, 0, size.width, size.height)
        placeLayer(null)
        return
      }
      const window = visibleWindow(viewport, time, plot.height)
      const msPerPx = viewport.span / plot.width
      const fine = msPerPx <= LIVE_COLUMN_MS * LIVE_COLUMNS_PER_PIXEL
      const grids = fine ? [history, live] : [history]
      const top = grids[grids.length - 1]

      updateCutoffs(top, window, time, dt)

      const windowMs = ladderWindow(view.clustering * CLUSTER_PX * msPerPx)
      const visibleTrades = trades.between(window.left - windowMs, window.right)
      const bubbles = view.bubbles
        ? clusterTrades(visibleTrades, { tick: view.tick, step: view.step, windowMs, maxRadius: view.bubbleSize, calc: view.bubbleCalc, fill: view.bubbleFill })
        : []
      const newest = top.latest ?? history.latest
      const newestGrid = top.latest !== null ? top : history
      layer.update({
        width: plot.width, height: plot.height, ...window,
        lower: cut.lower, upper: cut.upper,
        grids: view.heatmap ? grids : [],
        extend: view.heatmap && newest !== null ? { grid: newestGrid, column: newest, from: newestGrid.timeOf(newest + 1) } : null,
        bubbles,
        background: view.colors.background, buy: view.colors.buy, sell: view.colors.sell, outline: view.colors.outline,
      })
      placeLayer(region && { x: snap(region.x), y: snap(region.y), width: plot.width, height: plot.height })
      env.gpu.invalidate()

      const xOf = (at: number) => ((at - window.left) / (window.right - window.left)) * plot.width
      drawOverlay(g, {
        width: size.width, height: size.height, plotWidth: plot.width, plotHeight: plot.height, window,
        levelPrice, decimals: view.decimals, colors: view.colors, font: view.font,
        now: status.ready ? time : null,
        quotes: view.bestPrices ? quoteSteps(top, history, window, time, xOf) : null,
        extendTo: plot.width,
        depth: view.depth && latest ? depthBars(latest, window) : null,
        volume: view.volume ? volumeBars(visibleTrades, msPerPx, xOf) : null,
        crosshair: drag?.timing ? null : crosshair,
      })
    },
    dispose() {
      clearInterval(sampler)
      loading.abort()
      stopDepth()
      stopTrades()
      env.gpu.remove(layer)
      layer.dispose()
    },
  }

  /** 舞台的视口按设备像素对齐，跟文字层的画布对得上。 */
  function snap(value: number) {
    return Math.round(value * size.ratio) / size.ratio
  }

  function placeLayer(rect: PaintRegion | null) {
    const key = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : ''
    if (key === placed) return
    placed = key
    env.gpu.place(layer, rect)
  }

  function updateCutoffs(top: HeatGrid, window: ReturnType<typeof visibleWindow>, time: number, dt: number) {
    if (time - cut.at >= CUTOFF_EVERY_MS) {
      cut.at = time
      const c0 = (grid: HeatGrid) => grid.columnOf(window.left)
      const c1 = (grid: HeatGrid) => grid.columnOf(Math.min(window.right, time))
      const ranks = [view.lowerPercentile, view.upperPercentile]
      const levels: [number, number] = [Math.floor(window.bottom), Math.ceil(window.top)]
      const found = top.percentiles(c0(top), c1(top), ...levels, ranks) ?? (top === history ? null : history.percentiles(c0(history), c1(history), ...levels, ranks))
      if (found) {
        cut.targetLower = found[0]
        cut.targetUpper = found[1]
        if (!cut.seeded) {
          cut.lower = found[0]
          cut.upper = found[1]
          cut.seeded = true
        }
      }
    }
    // 平滑跟着本来就要画的帧走（实时每 100ms 一列），不为它另外要帧：不然 12 个面板一直按 60 帧重画。
    const k = 1 - Math.exp(-Math.max(0, dt) / CUTOFF_TAU)
    cut.lower += (cut.targetLower - cut.lower) * k
    cut.upper += (cut.targetUpper - cut.upper) * k
  }
}

const midOf = (bid: number | null, ask: number | null) => (bid !== null && ask !== null ? (bid + ask) / 2 : bid ?? ask)

/** 补来的一本盘口写进粗格子：价格已按桶归好（买盘在桶下沿、卖盘在上沿），换成档；实时已经写过的列不动。 */
function writeSnapshot(grid: HeatGrid, snapshot: DepthSnapshot, levelPrice: number) {
  const column = grid.columnOf(snapshot.time)
  if (grid.has(column)) return
  const levels = new Map<number, number>()
  let bid: number | null = null
  let ask: number | null = null
  for (const { price, amount } of snapshot.bids) {
    const level = Math.round(price / levelPrice)
    levels.set(level, (levels.get(level) ?? 0) + amount)
    bid = bid === null ? level : Math.max(bid, level)
  }
  for (const { price, amount } of snapshot.asks) {
    const level = Math.round(price / levelPrice)
    levels.set(level, (levels.get(level) ?? 0) + amount)
    ask = ask === null ? level : Math.min(ask, level)
  }
  const mid = midOf(bid, ask)
  if (mid === null) return
  grid.write(column, levels, bid, ask, mid)
}

/** 买一卖一的阶梯：可见的每一列（细格子没写过的列看粗格子），相邻相同的并成一段。 */
function quoteSteps(top: HeatGrid, history: HeatGrid, window: ReturnType<typeof visibleWindow>, time: number, xOf: (at: number) => number): QuoteStep[] {
  const steps: QuoteStep[] = []
  const first = top.columnOf(window.left)
  const last = top.columnOf(Math.min(window.right, time))
  for (let column = first; column <= last; column += 1) {
    const quote = top.has(column) ? top.quote(column) : top === history ? null : history.quote(history.columnOf(top.timeOf(column)))
    if (!quote || (quote.bid === null && quote.ask === null)) continue
    const x0 = xOf(top.timeOf(column))
    const x1 = xOf(top.timeOf(column + 1))
    const previous = steps.at(-1)
    if (previous && previous.bid === quote.bid && previous.ask === quote.ask && Math.abs(previous.x1 - x0) < 0.01) previous.x1 = x1
    else steps.push({ x0, x1, bid: quote.bid, ask: quote.ask })
  }
  return steps
}

/** 盘口条：可见档位里卖一以上的卖单、买一以下的买单。 */
function depthBars(column: NonNullable<ReturnType<typeof bookColumn>>, window: ReturnType<typeof visibleWindow>): DepthBar[] {
  const bars: DepthBar[] = []
  for (const [level, amount] of column.levels) {
    if (level < window.bottom - 1 || level > window.top + 1 || amount <= 0) continue
    if (column.ask !== null && level >= column.ask) bars.push({ level, amount, side: 'ask' })
    else if (column.bid !== null && level <= column.bid) bars.push({ level, amount, side: 'bid' })
  }
  return bars
}

/** 成交量：每桶至少 3 像素宽，桶的时长取整到固定的一串。 */
function volumeBars(visible: readonly Trade[], msPerPx: number, xOf: (at: number) => number): VolumeBar[] {
  const binMs = ladderWindow(VOLUME_BIN_PX * msPerPx)
  const width = binMs / msPerPx
  return volumeBins(visible, binMs).map((bin) => ({ x: xOf(bin.time), width, buy: bin.buy, sell: bin.sell }))
}
