// SPDX-License-Identifier: AGPL-3.0-only
import { HeatGrid, OrderBook, heatLut, type DepthSnapshot, type Trade } from '@katanaview/chart'
import { orderDerivedFeed } from '@katanaview/market/order-events'
import {
  HeatmapLayer,
  groundProjector,
  type GroundProjector,
  type HeatCamera,
  type HeatPath,
  type HeatRect,
} from '@katanaview/chart/gpu'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { TIME_AXIS_HEIGHT } from './heatmap-view'
import { TradeLog, bookColumn, clusterWithStats, cvdPoints, ladderWindow, volumeBins } from './heatmap-data'
import {
  drawOverlay,
  drawTicks3d,
  lineWidth,
  priceAxisWidth,
  snapTo,
  timeTickEvery,
  type DepthBar,
  type VolumeBar,
} from './heatmap-draw'
import { bubbleScale, defaultCamera, dolly, groundDrag, orbit } from './heatmap-camera'
import {
  HEATMAP_LEGEND_MS,
  HEATMAP_LIVE,
  HEATMAP_SUMMARY_MS,
  type HeatmapColors,
  type HeatmapLegend,
  type HeatmapStatus,
  type HeatmapSummary,
  type HeatmapView,
} from './heatmap-view'
import {
  DRAG_THRESHOLD,
  followPrice,
  goLive,
  initialViewport,
  panPrice,
  panTime,
  scrollTime,
  stretchPrice,
  visibleWindow,
  zoomPrice,
  zoomTime,
} from './heatmap-viewport'
import { paletteById } from './palettes'

// 热力图在画图 Worker 里的那一半（ATAS Heatmap 的 2D 模式）：订盘口与逐笔、补历史、记视图状态，
// 热力、时间网格、买一卖一线、气泡是自己的 GPU 层（Worker 里的 GPU 画完拷进这块画布的画面那一块），坐标轴、盘口条、成交量、
// 「现在」线、十字线接着画在同一块画布上。
// - 实时 100ms 一列（细格子，留约 5 分钟）；同时每秒并一列、每档取最大量（粗格子，留约 34 分钟），打开时补的 15 分钟历史
//   也是 1 秒一列（照 OpenMarket 的盘口历史，见 #32 决定 3）。一个像素盖住不超过 4 列细格子时细格子盖在粗格子上
//   （GPU 在像素盖住的列里取最大量），再缩小只看粗的。
// - 颜色上下限：可见区域里非空格子的百分位（Cut-off Lower / Upper %），每 250ms 重算一次、按时间平滑约 0.5 秒（免得画面闪）；
//   平滑只在本来就要画的帧上推进（实时每 100ms 一帧），不为它另外要帧。
// - 3D 当前盘口的墙升降（#64，约 150ms）要连着的帧才看得出是动的：层回报还在动时要下一帧。盘口一直在变时 3D 面板就一直按显示器的
//   帧率画（2D 照旧 100ms 一帧）；12 个面板含 3D 时的开销在 测试机上量（#65）。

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
/** 买一卖一线多宽（CSS 像素，取整到物理像素）、延伸的虚线画几空几、虚线的不透明度（ATAS Web 量的：约 2 像素宽，画 7 空 4.5）。 */
const QUOTE_LINE = 2
const QUOTE_DASH: readonly [number, number] = [7, 4.5]
const QUOTE_DASH_ALPHA = 0.9
/**
 * 时间网格：一个物理像素宽的白线的不透明度。ATAS Web 量的是暗格子上 +4（sRGB）；GPU 在线性空间里混色，暗处一点白就亮得多
 * （0.04 量出来是 +41），sRGB 20 → 24 在线性空间里只差约 0.002。
 */
const GRID_ALPHA = 0.0025

/** 买一卖一阶梯的一段：from–to（毫秒）这段时间里的买一、卖一（档）。 */
type QuoteStep = { from: number; to: number; bid: number | null; ask: number | null }

type Drag = { x: number; y: number; startX: number; mode: 'plot' | 'axis'; timing: boolean }
/** 3D 的拖动：转镜头（orbit）或右键挪看的那一段（pan）；pending 是还没过门槛的时间位移（像素，跟 2D 的横向门槛同一个）。 */
type Drag3d = { x: number; y: number; mode: 'orbit' | 'pan'; pending: number; timing: boolean }

export function createHeatmapPainter(env: PainterEnv, initial: unknown, initialSize: PaintSize): Painter {
  let view = initial as HeatmapView
  let size = initialSize
  let viewport = initialViewport()
  let palette = view.palette
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(paletteById(palette).stops))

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
  /** 3D 刻度用的投影：镜头（整个换掉才算变）或画面大小变了才重做。 */
  let projector: { camera: HeatCamera; width: number; height: number; value: GroundProjector } | null = null
  /** 3D 的镜头（不存进设置：每次打开都从默认的看起；切回 2D 再切回 3D 时接着上次的）。null 是默认镜头，按画面大小摆、面板大小变了跟着变。 */
  let camera: HeatCamera | null = null
  /** 默认镜头按哪个画面大小算的：大小不变就不重算。 */
  let home: { width: number; height: number; camera: HeatCamera } | null = null
  let drag3d: Drag3d | null = null
  let plot = { width: 0, height: 0, axis: 0 }
  let legendKey = ''
  let legendAt = -Infinity

  const status: HeatmapStatus = {
    ready: false,
    live: false,
    following: true,
    span: viewport.span,
    pxPerLevel: viewport.pxPerLevel,
    history: 'loading',
    notice: null,
    gpuError: null,
    legend: null,
    summary: null,
  }
  const report = (patch: Partial<HeatmapStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof HeatmapStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }

  // 逐笔委托模式（#2637）：盘口、成交、盘口历史都从委托事件重建，其余照旧。
  const { getOrderEvents, subscribeOrderEvents } = env.feed
  const feed =
    view.source === 'orders' && getOrderEvents && subscribeOrderEvents
      ? orderDerivedFeed(
          {
            getOrderEvents: getOrderEvents.bind(env.feed),
            subscribeOrderEvents: subscribeOrderEvents.bind(env.feed),
          },
          env.now,
          view.tradingDay,
          view.orderTexts,
        )
      : env.feed
  const stopDepth = feed.subscribeDepth!(
    { symbol: env.symbol },
    (update) => {
      book.apply(update)
      if (book.time !== null) report({ ready: true })
    },
    (connected, message) => report({ live: connected, notice: connected ? null : (message ?? null) }),
  )
  // 先订再拉：历史回来之前到的实时成交按 id 去重并进来，不重不漏。
  const stopTrades =
    feed.subscribeTrades?.({ symbol: env.symbol }, (batch) => {
      if (trades.add(batch)) env.invalidate()
    }) ?? (() => {})

  /** 每 100ms 把盘口记进当前这一列（细格子整列换、粗格子每档取较大的）。 */
  const sampler = setInterval(() => {
    if (book.time === null) return
    const column = bookColumn(book.bids, book.asks, view.tick, view.step)
    const mid = midOf(column.bid, column.ask)
    if (mid === null) return
    latest = column
    const now = env.now()
    live.write(live.columnOf(now), column.levels, column.bid, column.ask, mid)
    history.write(history.columnOf(now), column.levels, column.bid, column.ask, mid, true)
    env.invalidate()
  }, LIVE_COLUMN_MS)

  let summaryKey = ''
  const summarizer = setInterval(() => {
    if (!latest) return
    let top: HeatmapSummary | null = null
    for (const [level, amount] of latest.levels)
      if (top === null || amount > top.amount)
        top = {
          price: level * view.tick * view.step,
          amount,
          side: latest.bid !== null && level <= latest.bid ? 'bid' : 'ask',
        }
    const key = JSON.stringify(top)
    if (key === summaryKey) return
    summaryKey = key
    report({ summary: top })
  }, HEATMAP_SUMMARY_MS)

  let loading = new AbortController()
  const loadHistory = () => {
    loading.abort()
    loading = new AbortController()
    const { signal } = loading
    const end = env.now()
    const start = Math.floor((end - HISTORY_MS) / HISTORY_COLUMN_MS) * HISTORY_COLUMN_MS
    const levelPrice = view.tick * view.step
    if (feed.getDepthHistory) {
      report({ history: 'loading' })
      feed
        .getDepthHistory({
          symbol: env.symbol,
          start,
          end,
          step: HISTORY_COLUMN_MS,
          group: levelPrice,
          depth: HISTORY_DEPTH,
          signal,
        })
        .then(
          (books) => {
            if (signal.aborted) return
            for (const snapshot of books) writeSnapshot(history, snapshot, levelPrice)
            report({ history: 'ready' })
            env.invalidate()
          },
          () => {
            if (!signal.aborted) report({ history: 'error' })
          },
        )
    } else {
      report({ history: 'none' })
    }
    feed.getTrades?.({ symbol: env.symbol, start, end, limit: HISTORY_TRADES, signal }).then(
      (past) => {
        if (!signal.aborted && trades.add(past)) env.invalidate()
      },
      () => {},
    )
  }
  loadHistory()

  const now = () => env.now()

  return {
    view(next) {
      const before = view
      view = next as HeatmapView
      // 换了 2D / 3D：手上没松开的拖动作废，不带到另一种模式里去。
      if (view.mode !== before.mode) {
        drag = null
        drag3d = null
      }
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
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === HEATMAP_LIVE) viewport = goLive(viewport)
      } else if (input.type === 'wheel' && input.shift) {
        // Shift+滚轮平移时间，2D、3D 一样（3D 里不按 Shift 的滚轮推拉镜头）。
        viewport = scrollTime(viewport, input.deltaY, now(), plot.width)
      } else if (view.mode === '3d') {
        input3d(input)
      } else if (input.type === 'wheel') {
        if (input.x === undefined) return
        viewport =
          input.x > plot.width
            ? zoomPrice(viewport, input.deltaY)
            : zoomTime(viewport, input.deltaY, input.x, now(), plot.width)
      } else if (input.type === 'dblclick') {
        // 双击热力区回到实时；双击价格轴没反应（照 ATAS Web）。
        if (input.x <= plot.width && input.y <= plot.height) viewport = goLive(viewport)
      } else {
        crosshair = input.phase === 'leave' ? null : { x: input.x, y: input.y }
        if (input.phase === 'down') {
          // 右键在 2D 里没有用处（画布只在 3D 时才转右键，这里再挡一次）。
          if (input.button === 'secondary') return
          drag = {
            x: input.x,
            y: input.y,
            startX: input.x,
            mode: input.x > plot.width ? 'axis' : 'plot',
            timing: false,
          }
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
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, env.canvas.width, env.canvas.height)
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const levelPrice = view.tick * view.step
      const middle = viewport.center ?? midOf(latest?.bid ?? null, latest?.ask ?? null) ?? 0
      // 画面那一块按设备像素对齐：GPU 那层正好铺满整数个物理像素，坐标轴从下一个像素起画，中间不留半个像素的缝
      // （175% 时 1 个 CSS 像素是 1.75 个物理像素，不对齐的话宽度一变，交界那一列一会儿是热力、一会儿是底色）。
      const snap = (css: number) => Math.max(0, Math.floor(css * size.ratio) / size.ratio)
      // 3D 铺满整块画布：2D 的坐标轴在 3D 里不对，刻度另外投影着画（#63）。
      const deep = view.mode === '3d'
      const axis = deep ? 0 : priceAxisWidth(g, view.font, (Math.abs(middle) * levelPrice * 10).toFixed(view.decimals))
      plot = { width: snap(size.width - axis), height: snap(size.height - (deep ? 0 : TIME_AXIS_HEIGHT)), axis }

      const mid = latest ? midOf(latest.bid, latest.ask) : null
      if (mid !== null) {
        const next = followPrice(viewport, mid, plot.height, dt)
        if (next !== viewport) {
          viewport = next
          env.invalidate()
        }
      }
      if (viewport.center === null || plot.width <= 0 || plot.height <= 0) return
      const window = visibleWindow(viewport, time, plot.height)
      const msPerPx = viewport.span / plot.width
      const fine = msPerPx <= LIVE_COLUMN_MS * LIVE_COLUMNS_PER_PIXEL
      const grids = fine ? [history, live] : [history]
      const top = grids[grids.length - 1]

      updateCutoffs(top, window, time, dt)

      const windowMs = ladderWindow(view.clustering * CLUSTER_PX * msPerPx)
      const visibleTrades = trades.between(window.left - windowMs, window.right)
      const { bubbles: clustered, stats } = view.bubbles
        ? clusterWithStats(visibleTrades, {
            tick: view.tick,
            step: view.step,
            windowMs,
            maxRadius: view.bubbleSize,
            calc: view.bubbleCalc,
            fill: view.bubbleFill,
          })
        : { bubbles: [], stats: null }
      reportLegend(time, {
        heat: view.heatmap && cut.seeded ? { lower: cut.lower, upper: cut.upper } : null,
        bubbles: stats,
      })
      // 3D 的镜头：没动过就是这个画面大小下的默认镜头。气泡半径按默认镜头从屏幕像素换成地面上的长度。
      const view3d = deep ? (camera ?? homeCamera()) : null
      const scale = view3d ? bubbleScale(homeCamera(), plot.width, plot.height) : 1
      const bubbles = view3d ? clustered.map((bubble) => ({ ...bubble, radius: bubble.radius * scale })) : clustered
      const newest = top.latest ?? history.latest
      const newestGrid = top.latest !== null ? top : history
      const xOf = (at: number) => ((at - window.left) / (window.right - window.left)) * plot.width
      const steps = view.bestPrices ? quoteSteps(top, history, window, time) : []
      const last = steps.at(-1)
      const moving = layer.update({
        width: plot.width,
        height: plot.height,
        ...window,
        lower: cut.lower,
        upper: cut.upper,
        grids: view.heatmap ? grids : [],
        extend:
          view.heatmap && newest !== null
            ? { grid: newestGrid, column: newest, from: newestGrid.timeOf(newest + 1) }
            : null,
        rects: deep
          ? []
          : [
              ...gridRects(window, plot, msPerPx, xOf, size.ratio),
              ...quoteRects(steps, window, plot, size.ratio, view.colors, xOf),
            ],
        bubbles,
        background: view.colors.background,
        buy: view.colors.buy,
        sell: view.colors.sell,
        camera: view3d,
        paths: deep ? quotePaths(steps, window, view.colors) : [],
        now: deep && status.ready ? { time, color: view.colors.now } : null,
        clock: time,
      })
      // 当前盘口的墙还在升降（3D），下一帧接着画。
      if (moving) env.invalidate()
      env.gpu.draw(layer, g, plot.width, plot.height, size.ratio)
      if (view3d) {
        // 3D：刻度与买一卖一标签投影着画（跟 GPU 那层同一个镜头），时间刻度沿靠镜头的地面边；盘口条、成交量条、十字线不画。
        if (projector?.camera !== view3d || projector.width !== plot.width || projector.height !== plot.height) {
          projector = {
            camera: view3d,
            width: plot.width,
            height: plot.height,
            value: groundProjector(view3d, plot.width, plot.height),
          }
        }
        drawTicks3d(g, {
          width: plot.width,
          height: plot.height,
          window,
          levelPrice,
          decimals: view.decimals,
          colors: view.colors,
          font: view.font,
          now: status.ready ? time : null,
          project: projector.value.project,
          eye: projector.value.eye,
          target: { x: view3d.target.x * plot.width, z: -view3d.target.z * plot.height },
          labels: last ? { bid: last.bid, ask: last.ask } : null,
          names: view.names,
          ratio: size.ratio,
        })
        return
      }

      drawOverlay(g, {
        width: size.width,
        height: size.height,
        plotWidth: plot.width,
        plotHeight: plot.height,
        window,
        levelPrice,
        decimals: view.decimals,
        colors: view.colors,
        font: view.font,
        ratio: size.ratio,
        now: status.ready ? time : null,
        labels: last ? { bid: last.bid, ask: last.ask } : null,
        names: view.names,
        depth: view.depth && latest ? depthBars(latest, window) : null,
        volume: view.volume ? volumeBars(visibleTrades, msPerPx, xOf) : null,
        volumeMode: view.volumeMode,
        volumeByDelta: view.volumeByDelta,
        lastPrice: view.lastPrice ? (trades.last?.price ?? null) : null,
        cvd: view.cvd ? cvdOf(trades, window.left, window.right, msPerPx) : null,
        crosshair: drag?.timing ? null : crosshair,
      })
    },
    dispose() {
      clearInterval(sampler)
      clearInterval(summarizer)
      loading.abort()
      stopDepth()
      stopTrades()
      layer.dispose()
    },
  }

  /**
   * 图例的读数回报：关着图例就清空；开着时读数按 3 位有效数字取整后没变就不报，变了也至少隔 HEATMAP_LEGEND_MS 才报
   * （颜色上限在平滑过程中每帧都在微动，不限频会让主线程每帧重渲染图例）。
   */
  function reportLegend(time: number, next: HeatmapLegend) {
    if (!view.legend) {
      legendKey = ''
      if (status.legend !== null) report({ legend: null })
      return
    }
    const key = JSON.stringify(next, (_key, value) =>
      typeof value === 'number' ? Number(value.toPrecision(3)) : value,
    )
    if (key === legendKey || time - legendAt < HEATMAP_LEGEND_MS) return
    legendKey = key
    legendAt = time
    report({ legend: next })
  }

  /** 这个画面大小下的默认镜头（整块地形都在画面里，见 defaultCamera）。 */
  function homeCamera(): HeatCamera {
    if (home?.width !== plot.width || home.height !== plot.height)
      home = { width: plot.width, height: plot.height, camera: defaultCamera(plot.width, plot.height) }
    return home.camera
  }

  /**
   * 3D 的输入（#60）：拖动旋转、滚轮缩放、右键拖动照 2D 的拖动挪时间与价格、双击复位镜头并回到实时。
   * 右键拖动跟 2D 一个规矩：时间方向攒够 DRAG_THRESHOLD 像素才挪时间（这时离开跟随实时），价格方向随手走、不离开跟随。
   */
  function input3d(input: Exclude<PaintInput, { type: 'command' }>) {
    if (input.type === 'wheel') {
      camera = dolly(camera ?? homeCamera(), input.deltaY)
    } else if (input.type === 'dblclick') {
      camera = null
      viewport = goLive(viewport)
    } else if (input.phase === 'down') {
      drag3d = {
        x: input.x,
        y: input.y,
        mode: input.button === 'secondary' ? 'pan' : 'orbit',
        pending: 0,
        timing: false,
      }
    } else if (input.phase === 'up') {
      drag3d = null
    } else if (input.phase === 'move' && drag3d) {
      const dx = input.x - drag3d.x
      const dy = input.y - drag3d.y
      if (drag3d.mode === 'orbit') {
        camera = orbit(camera ?? homeCamera(), dx, dy, plot.height)
      } else {
        const moved = groundDrag(camera ?? homeCamera(), dx, dy, plot.width, plot.height)
        if (drag3d.timing) viewport = panTime(viewport, moved.time, now(), plot.width)
        else if (Math.abs((drag3d.pending += moved.time)) >= DRAG_THRESHOLD) {
          drag3d.timing = true
          viewport = panTime(viewport, drag3d.pending, now(), plot.width)
        }
        viewport = panPrice(viewport, moved.price)
      }
      drag3d.x = input.x
      drag3d.y = input.y
    }
  }

  function updateCutoffs(top: HeatGrid, window: ReturnType<typeof visibleWindow>, time: number, dt: number) {
    if (time - cut.at >= CUTOFF_EVERY_MS) {
      cut.at = time
      const c0 = (grid: HeatGrid) => grid.columnOf(window.left)
      const c1 = (grid: HeatGrid) => grid.columnOf(Math.min(window.right, time))
      const ranks = [view.lowerPercentile, view.upperPercentile]
      const levels: [number, number] = [Math.floor(window.bottom), Math.ceil(window.top)]
      const found =
        top.percentiles(c0(top), c1(top), ...levels, ranks) ??
        (top === history ? null : history.percentiles(c0(history), c1(history), ...levels, ranks))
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

const midOf = (bid: number | null, ask: number | null) =>
  bid !== null && ask !== null ? (bid + ask) / 2 : (bid ?? ask)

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
function quoteSteps(
  top: HeatGrid,
  history: HeatGrid,
  window: ReturnType<typeof visibleWindow>,
  time: number,
): QuoteStep[] {
  const steps: QuoteStep[] = []
  const first = top.columnOf(window.left)
  const last = top.columnOf(Math.min(window.right, time))
  for (let column = first; column <= last; column += 1) {
    const quote = top.has(column)
      ? top.quote(column)
      : top === history
        ? null
        : history.quote(history.columnOf(top.timeOf(column)))
    if (!quote || (quote.bid === null && quote.ask === null)) continue
    const from = top.timeOf(column)
    const to = top.timeOf(column + 1)
    const previous = steps.at(-1)
    if (previous && previous.bid === quote.bid && previous.ask === quote.ask && previous.to === from) previous.to = to
    else steps.push({ from, to, bid: quote.bid, ask: quote.ask })
  }
  return steps
}

type Plot = { width: number; height: number }

/** 时间网格：每个时间刻度一条一个物理像素宽的淡白竖线（跟时间轴的刻度一样隔），画在热力上、线和气泡下。 */
function gridRects(
  window: ReturnType<typeof visibleWindow>,
  plot: Plot,
  msPerPx: number,
  xOf: (at: number) => number,
  ratio: number,
): HeatRect[] {
  const snap = snapTo(ratio)
  const hair = lineWidth(1, ratio)
  const step = timeTickEvery(msPerPx)
  const rects: HeatRect[] = []
  for (let time = Math.ceil(window.left / step) * step; time <= window.right; time += step) {
    rects.push({ x: snap(xOf(time)), y: 0, width: hair, height: plot.height, color: '#ffffff', alpha: GRID_ALPHA })
  }
  return rects
}

/**
 * 买一卖一的阶梯线，给 GPU 层画（压在气泡下面，照 ATAS Web）：横段与竖段都是 QUOTE_LINE 宽的矩形，按物理像素对齐；
 * 最后一段之后虚线延伸到画面右边。坐标原点在画面左下（跟 GPU 层一样）。
 */
function quoteRects(
  steps: readonly QuoteStep[],
  window: ReturnType<typeof visibleWindow>,
  plot: Plot,
  ratio: number,
  colors: HeatmapColors,
  xOf: (at: number) => number,
): HeatRect[] {
  const snap = snapTo(ratio)
  const line = lineWidth(QUOTE_LINE, ratio)
  const yOf = (level: number) => snap(((level - window.bottom) / (window.top - window.bottom)) * plot.height - line / 2)
  const rects: HeatRect[] = []
  for (const side of ['ask', 'bid'] as const) {
    const color = colors[side]
    let previous: { x: number; y: number } | null = null
    for (const step of steps) {
      const level = step[side]
      if (level === null) {
        previous = null
        continue
      }
      const y = yOf(level)
      const x0 = snap(xOf(step.from))
      const x1 = snap(xOf(step.to))
      if (previous && Math.abs(previous.x - x0) < 0.5 && previous.y !== y) {
        rects.push({
          x: snap(x0 - line / 2),
          y: Math.min(previous.y, y),
          width: line,
          height: Math.abs(y - previous.y) + line,
          color,
          alpha: 1,
        })
      }
      if (x1 > x0) rects.push({ x: x0, y, width: x1 - x0, height: line, color, alpha: 1 })
      previous = { x: x1, y }
    }
    const last = steps.at(-1)
    if (previous && last && last[side] !== null && previous.x < plot.width) {
      rects.push({
        x: previous.x,
        y: previous.y,
        width: plot.width - previous.x,
        height: line,
        color,
        alpha: QUOTE_DASH_ALPHA,
        dash: QUOTE_DASH,
      })
    }
  }
  return rects
}

/**
 * 3D 的买一卖一线：同一套阶梯，交时间与档（层把它贴到地形顶面上）；换档处在同一时刻上下，这一边没有报价的地方断开另起一条。
 * 最后一段之后照 2D 用虚线延伸到画面右边。
 */
function quotePaths(
  steps: readonly QuoteStep[],
  window: ReturnType<typeof visibleWindow>,
  colors: HeatmapColors,
): HeatPath[] {
  const paths: HeatPath[] = []
  for (const side of ['ask', 'bid'] as const) {
    const color = colors[side]
    let points: { time: number; level: number }[] = []
    const flush = () => {
      if (points.length > 1) paths.push({ points, color, alpha: 1 })
      points = []
    }
    let previous: QuoteStep | null = null
    for (const step of steps) {
      const level = step[side]
      if (level === null) {
        flush()
        previous = null
        continue
      }
      if (!previous || previous.to !== step.from) flush()
      if (points.length === 0 || previous?.[side] !== level) points.push({ time: step.from, level })
      points.push({ time: step.to, level })
      previous = step
    }
    const end = previous ? points.at(-1) : undefined
    flush()
    if (end && end.time < window.right)
      paths.push({
        points: [end, { time: window.right, level: end.level }],
        color,
        alpha: QUOTE_DASH_ALPHA,
        dash: QUOTE_DASH,
      })
  }
  return paths
}

/** 盘口条：可见档位里卖一以上的卖单、买一以下的买单。 */
function depthBars(
  column: NonNullable<ReturnType<typeof bookColumn>>,
  window: ReturnType<typeof visibleWindow>,
): DepthBar[] {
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
  return volumeBins(visible, binMs).map((bin) => ({
    x: xOf(bin.time),
    width,
    buy: bin.buy,
    sell: bin.sell,
    count: bin.count,
  }))
}

/** CVD 条：窗口左边那个桶的起点之前的累计买减卖是起点，之后每桶往上加（桶宽跟成交量条一样）。 */
function cvdOf(log: TradeLog, left: number, right: number, msPerPx: number) {
  const binMs = ladderWindow(VOLUME_BIN_PX * msPerPx)
  const from = Math.floor(left / binMs) * binMs
  const base = log.deltaBefore(from)
  return { base, points: cvdPoints(log.between(from, right), binMs, base) }
}
