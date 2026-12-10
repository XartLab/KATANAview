// SPDX-License-Identifier: AGPL-3.0-only
import { HeatGrid, OrderBook, heatLut, type DepthSnapshot, type Trade } from '@katanaview/chart'
import { HeatmapLayer, groundProjector, type GroundProjector, type HeatCamera } from '@katanaview/chart/gpu'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { TIME_AXIS_HEIGHT } from './heatmap-view'
import { TradeLog, bookColumn, clusterWithStats, cvdPoints, ladderWindow, volumeBins } from './heatmap-data'
import { drawOverlay, drawTicks3d, priceAxisWidth, timeTickEvery, type DepthBar, type VolumeBar } from './heatmap-draw'
import { Cutoffs, gridRects, stepPaths, stepRects, type LevelStep } from './heatmap-lines'
import { bubbleScale } from './heatmap-camera'
import { HeatNavigator } from './heatmap-navigation'
import {
  HEATMAP_LEGEND_MS,
  HEATMAP_LIVE,
  HEATMAP_SUMMARY_MS,
  type HeatmapLegend,
  type HeatmapStatus,
  type HeatmapSummary,
  type HeatmapView,
} from './heatmap-view'
import { followPrice, visibleWindow } from './heatmap-viewport'
import { paletteById } from './palettes'
import { createVolumeFieldPainter, type FieldModuleLoader } from './volume-field-painter'
import { loadFieldModule } from './volume-field-wasm'

// 热力图在画图 Worker 里的那一半。数据源「挂单」在这个文件（下面），「成交量场」在 volume-field-painter.ts（#2819），
// 两者共用 GPU 层、视图与操作（heatmap-navigation.ts）、阶梯线与颜色上下限（heatmap-lines.ts）。
// 挂单（ATAS Heatmap 的 2D 模式）：订盘口与逐笔、补历史、记视图状态，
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
/** 成交量一桶至少几像素。 */
const VOLUME_BIN_PX = 3
/** 气泡聚合窗：Clustering 每 1.0 是 10 像素宽的时间。 */
const CLUSTER_PX = 10
/** 一个像素最多盖住几列细格子还画细格子（GPU 那边一个像素最多看 4 列）。 */
const LIVE_COLUMNS_PER_PIXEL = 4
/** 买一卖一阶梯里每段的两条线：levels[ASK]、levels[BID]（档）。 */
const ASK = 0
const BID = 1

/**
 * 热力图的画家：按数据源建挂单或成交量场（#2819）的那一个。换了数据源、成交量场换了 K 线周期或档位（格子按档算），
 * 旧的放掉、建新的（重新订阅、重新取历史）；别的设置交给它自己。load 是取成交量场 wasm 的办法（测试里换成读文件）。
 */
export function createHeatmapPainter(
  env: PainterEnv,
  initial: unknown,
  initialSize: PaintSize,
  load: FieldModuleLoader = loadFieldModule,
): Painter {
  let view = initial as HeatmapView
  let size = initialSize
  const make = () =>
    view.source === 'volumeField' ? createVolumeFieldPainter(env, view, size, load) : createBookPainter(env, view, size)
  let current = make()
  return {
    view(next) {
      const before = view
      view = next as HeatmapView
      const rebuild =
        view.source !== before.source ||
        (view.source === 'volumeField' &&
          (view.field.interval !== before.field.interval || view.tick !== before.tick || view.step !== before.step))
      if (rebuild) {
        current.dispose()
        current = make()
        env.invalidate()
      } else current.view(view)
    },
    resize(next) {
      size = next
      current.resize(next)
    },
    input: (input) => current.input(input),
    draw: () => current.draw(),
    dispose: () => current.dispose(),
  }
}

/** 挂单（盘口热力）的画家。 */
function createBookPainter(env: PainterEnv, initial: HeatmapView, initialSize: PaintSize): Painter {
  let view = initial
  let size = initialSize
  const nav = new HeatNavigator(() => env.now())
  let palette = view.palette
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(paletteById(palette).stops))

  const book = new OrderBook()
  let live = new HeatGrid(LIVE_COLUMN_MS, LIVE_TILES)
  let history = new HeatGrid(HISTORY_COLUMN_MS, HISTORY_TILES)
  const trades = new TradeLog(TRADE_CAPACITY)
  /** 最近一次采样的那一本（按档位归并过）：盘口条与价格跟随用。 */
  let latest: ReturnType<typeof bookColumn> | null = null
  const cut = new Cutoffs()
  let lastDraw = 0
  /** 3D 刻度用的投影：镜头（整个换掉才算变）或画面大小变了才重做。 */
  let projector: { camera: HeatCamera; width: number; height: number; value: GroundProjector } | null = null
  let plot = { width: 0, height: 0, axis: 0 }
  let legendKey = ''
  let legendAt = -Infinity

  const status: HeatmapStatus = {
    ready: false,
    live: false,
    following: true,
    span: nav.viewport.span,
    pxPerLevel: nav.viewport.pxPerLevel,
    history: 'loading',
    gpuError: null,
    legend: null,
    summary: null,
  }
  const report = (patch: Partial<HeatmapStatus>) => {
    if (Object.entries(patch).every(([key, value]) => status[key as keyof HeatmapStatus] === value)) return
    Object.assign(status, patch)
    env.report({ ...status })
  }
  // 一建好就报一次整份状态：切换数据源时主线程手上还是上一个画家的状态。
  env.report({ ...status })

  const stopDepth = env.feed.subscribeDepth!(
    { symbol: env.symbol },
    (update) => {
      book.apply(update)
      if (book.time !== null) report({ ready: true })
    },
    (connected) => report({ live: connected }),
  )
  // 先订再拉：历史回来之前到的实时成交按 id 去重并进来，不重不漏。
  const stopTrades =
    env.feed.subscribeTrades?.({ symbol: env.symbol }, (batch) => {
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
    if (env.feed.getDepthHistory) {
      report({ history: 'loading' })
      env.feed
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
    env.feed.getTrades?.({ symbol: env.symbol, start, end, limit: HISTORY_TRADES, signal }).then(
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
      if (view.mode !== before.mode) nav.dropDrags()
      if (view.palette !== palette) {
        palette = view.palette
        layer.setPalette(heatLut(paletteById(palette).stops))
      }
      if (view.tick !== before.tick || view.step !== before.step) {
        // 换了档位：格子按档存，作废重建；成交存的是原始价格，不用重拉。
        live = new HeatGrid(LIVE_COLUMN_MS, LIVE_TILES)
        history = new HeatGrid(HISTORY_COLUMN_MS, HISTORY_TILES)
        latest = null
        nav.viewport = { ...nav.viewport, center: null }
        cut.reset()
        loadHistory()
      }
    },
    resize(next) {
      size = next
    },
    input(input: PaintInput) {
      if (input.type === 'command') {
        if (input.name === HEATMAP_LIVE) nav.live()
      } else nav.input(input, view.mode, plot)
      const { following, span, pxPerLevel } = nav.viewport
      report({ following, span, pxPerLevel })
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
      const middle = nav.viewport.center ?? midOf(latest?.bid ?? null, latest?.ask ?? null) ?? 0
      // 画面那一块按设备像素对齐：GPU 那层正好铺满整数个物理像素，坐标轴从下一个像素起画，中间不留半个像素的缝
      // （175% 时 1 个 CSS 像素是 1.75 个物理像素，不对齐的话宽度一变，交界那一列一会儿是热力、一会儿是底色）。
      const snap = (css: number) => Math.max(0, Math.floor(css * size.ratio) / size.ratio)
      // 3D 铺满整块画布：2D 的坐标轴在 3D 里不对，刻度另外投影着画（#63）。
      const deep = view.mode === '3d'
      const axis = deep ? 0 : priceAxisWidth(g, view.font, (Math.abs(middle) * levelPrice * 10).toFixed(view.decimals))
      plot = { width: snap(size.width - axis), height: snap(size.height - (deep ? 0 : TIME_AXIS_HEIGHT)), axis }

      const mid = latest ? midOf(latest.bid, latest.ask) : null
      if (mid !== null) {
        const next = followPrice(nav.viewport, mid, plot.height, dt)
        if (next !== nav.viewport) {
          nav.viewport = next
          env.invalidate()
        }
      }
      if (nav.viewport.center === null || plot.width <= 0 || plot.height <= 0) return
      const window = visibleWindow(nav.viewport, time, plot.height)
      const msPerPx = nav.viewport.span / plot.width
      const fine = msPerPx <= LIVE_COLUMN_MS * LIVE_COLUMNS_PER_PIXEL
      const grids = fine ? [history, live] : [history]
      const top = grids[grids.length - 1]

      const ranks = [view.lowerPercentile, view.upperPercentile] as const
      cut.update(top, history, window, Math.min(window.right, time), ranks, time, dt)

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
      const view3d = deep ? (nav.camera ?? nav.homeCamera(plot)) : null
      const scale = view3d ? bubbleScale(nav.homeCamera(plot), plot.width, plot.height) : 1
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
              ...gridRects(window, plot, timeTickEvery(msPerPx), xOf, size.ratio),
              ...stepRects(steps, [view.colors.ask, view.colors.bid], window, plot, size.ratio, xOf),
            ],
        bubbles,
        background: view.colors.background,
        buy: view.colors.buy,
        sell: view.colors.sell,
        camera: view3d,
        paths: deep ? stepPaths(steps, [view.colors.ask, view.colors.bid], window) : [],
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
          labels: last ? { bid: last.levels[BID], ask: last.levels[ASK] } : null,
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
        labels: last ? { bid: last.levels[BID], ask: last.levels[ASK] } : null,
        names: view.names,
        depth: view.depth && latest ? depthBars(latest, window) : null,
        volume: view.volume ? volumeBars(visibleTrades, msPerPx, xOf) : null,
        volumeMode: view.volumeMode,
        volumeByDelta: view.volumeByDelta,
        lastPrice: view.lastPrice ? (trades.last?.price ?? null) : null,
        cvd: view.cvd ? cvdOf(trades, window.left, window.right, msPerPx) : null,
        crosshair: nav.panning ? null : nav.crosshair,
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
): LevelStep[] {
  const steps: LevelStep[] = []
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
    if (previous && previous.levels[BID] === quote.bid && previous.levels[ASK] === quote.ask && previous.to === from)
      previous.to = to
    else steps.push({ from, to, levels: [quote.ask, quote.bid] })
  }
  return steps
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
