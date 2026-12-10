// SPDX-License-Identifier: AGPL-3.0-only
import { HeatGrid, heatLut, type Bar } from '@katanaview/chart'
import { HeatmapLayer, groundProjector, type GroundProjector, type HeatCamera } from '@katanaview/chart/gpu'
import type { VolumeFieldModule } from '@katanaview/volume-field'
import { formatDate, formatDateTime, formatHourMinute, formatMonthDayMinute, sameDay } from '../../time/format'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint-protocol'
import { drawOverlay, drawTicks3d, priceAxisWidth, type AxisMark, type TimeAxis, type VolumeBar } from './heatmap-draw'
import { Cutoffs, gridRects, stepPaths, stepRects } from './heatmap-lines'
import { HeatNavigator } from './heatmap-navigation'
import {
  HEATMAP_LEGEND_MS,
  HEATMAP_LIVE,
  TIME_AXIS_HEIGHT,
  type HeatmapLegend,
  type HeatmapStatus,
  type HeatmapView,
} from './heatmap-view'
import {
  MAX_PX_PER_LEVEL,
  MIN_PX_PER_LEVEL,
  NOW_AT,
  clamp,
  followPrice,
  visibleWindow,
  type Viewport,
} from './heatmap-viewport'
import { paletteById } from './palettes'
import { BAR_UNITS, FieldSeries, profileSteps, writeColumn, type FieldParams } from './volume-field-data'

// 热力图的「成交量场」数据源在画图 Worker 里的那一半（#2819）：面板的品种按「K 线周期」取 K 线（getBars 取历史、subscribeBars 接实时），
// 逐根交给 katana-volume-field（wasm，在这个 Worker 里加载）分摊成一列，写进跟挂单同一种 HeatGrid，交给同一个 HeatmapLayer 画
// 2D / 3D 地形。叠加滚动剖面的 POC 线、价值区上下沿、最新价线，底部是每根的总量；挂单才有的买一卖一线、盘口条、气泡、CVD 不画。
// - 时间轴按根排、不留休市空档（照 TradingView），刻度标那一根的真实时间（见 volume-field-data.ts 的 BAR_UNITS）。
// - 实时那根在变时只换最后一列（库的 replace），不整张重算、不轮询；有新的一根才加一列。
// - 看到最早一根左边时往前补一页历史（整串重算，已算的列不变）。
// 不学参照（QuantDinger 的 Dinger chart）的：格宽随可见区变、最后一根每跳一次整张重建、定时轮询。

/** 第一次取几根、往前一页补几根：跟图表的 loadUntil 一页一样（packages/chart/src/data/datafeed.ts 的 HISTORY_PAGE）。 */
const PAGE_BARS = 1000
/**
 * 最多留几根：格子一段 128 列，32 段正好 4096 根；一段最多 8 块 128 KB 的瓦片，K 线一般只占一两块，
 * 4096 根约 4–8 MB 显存。比视图最多看 3600 根（heatmap-viewport 的 MAX_SPAN）多一点。
 */
const MAX_BARS = 4096
const MAX_SPANS = MAX_BARS / 128
/** 成交量一根柱至少几像素：根太细时几根并一根（跟挂单的成交量条一样）。 */
const VOLUME_BIN_PX = 3
/** 时间刻度至少隔多少像素：根的时刻是 HH:MM 或 MM-DD HH:MM，比挂单带毫秒的标签短。 */
const BAR_TICK_GAP = 80
const BAR_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]

export type FieldModuleLoader = () => Promise<VolumeFieldModule>

const paramsOf = (view: HeatmapView): FieldParams => ({
  levelPrice: view.tick * view.step,
  wickWeight: view.field.wickWeight,
  window: view.field.window,
  valueArea: view.field.valueArea,
})

/** 周期是不是日内（秒、分、时；写法见 @katanaview/market 的 frames.ts）：日内的刻度标时分，日线以上标日期。 */
const intraday = (interval: string) => /^[SMH]\d+$/.test(interval)

/**
 * 按根的时间轴：刻度隔整数根，标那一根的真实开盘时间；日内跨了天的刻度标月日加时分，日线以上标日期。
 * 没有根的位置（最新一根右边留的空、最早一根左边）不标。
 */
export function barAxis(series: FieldSeries, interval: string): TimeAxis {
  const timeAt = (at: number) => series.at(Math.floor(at / BAR_UNITS))?.bar.time
  const daily = !intraday(interval)
  return {
    every: (unitsPerPx) =>
      (BAR_STEPS.find((bars) => (bars * BAR_UNITS) / unitsPerPx >= BAR_TICK_GAP) ?? BAR_STEPS.at(-1)!) * BAR_UNITS,
    label(at, every) {
      const time = timeAt(at)
      if (time === undefined) return ''
      if (daily) return formatDate(time)
      const before = timeAt(at - every)
      return before === undefined || !sameDay(before, time) ? formatMonthDayMinute(time) : formatHourMinute(time)
    },
    cursor(at) {
      const time = timeAt(at)
      if (time === undefined) return ''
      return daily ? formatDate(time) : formatDateTime(time)
    },
    sample: daily ? '0000-00-00' : '00-00 00:00',
  }
}

/** 底部的量：每根的总量，根太细时连着几根并一柱（每柱至少 VOLUME_BIN_PX 像素，按根序号对齐，平移时不跳）。 */
export function barVolumes(
  series: FieldSeries,
  left: number,
  right: number,
  unitsPerPx: number,
  xOf: (at: number) => number,
): VolumeBar[] {
  const first = series.firstIndex
  const last = series.lastIndex
  if (first === null || last === null) return []
  const per = Math.max(1, Math.ceil((VOLUME_BIN_PX * unitsPerPx) / BAR_UNITS))
  const bars: VolumeBar[] = []
  const from = Math.floor(Math.max(first, Math.floor(left / BAR_UNITS)) / per) * per
  for (let start = from; start <= Math.min(last, Math.ceil(right / BAR_UNITS)); start += per) {
    let volume = 0
    for (let index = start; index < start + per; index += 1) {
      const value = series.at(index)?.bar.volume ?? 0
      if (Number.isFinite(value) && value > 0) volume += value
    }
    bars.push({ x: xOf(start * BAR_UNITS), width: (per * BAR_UNITS) / unitsPerPx, buy: volume, sell: 0, count: 0 })
  }
  return bars
}

/** 第一次有数据时价格方向铺多满：看得见的那些根的最高到最低占画面高度的这么多，上下各留一点。 */
const FIT_SHARE = 0.85

/**
 * 第一次有数据时的价格范围：跟随实时时画面里那些根（最后 span × NOW_AT 那一段）的最低到最高铺满画面的 FIT_SHARE，中间对准它们的中点。
 * 挂单的默认每档 40 像素是看盘口用的，一根 K 线跨几十档，照它画只看得见一小截。没有有限的高低时原样交回。
 */
export function fitPrice(viewport: Viewport, series: FieldSeries, levelPrice: number, height: number): Viewport {
  const last = series.lastIndex
  if (last === null || height <= 0) return viewport
  const count = Math.max(1, Math.round((viewport.span / BAR_UNITS) * NOW_AT))
  let low = Infinity
  let high = -Infinity
  for (let index = last - count + 1; index <= last; index += 1) {
    const bar = series.at(index)?.bar
    if (!bar || !Number.isFinite(bar.low) || !Number.isFinite(bar.high)) continue
    low = Math.min(low, bar.low, bar.high)
    high = Math.max(high, bar.low, bar.high)
  }
  if (!Number.isFinite(low) || !Number.isFinite(high)) return viewport
  const levels = Math.max(1, (high - low) / levelPrice)
  return {
    ...viewport,
    center: (low + high) / 2 / levelPrice,
    pxPerLevel: clamp((height * FIT_SHARE) / levels, MIN_PX_PER_LEVEL, MAX_PX_PER_LEVEL),
  }
}

export function createVolumeFieldPainter(
  env: PainterEnv,
  initial: HeatmapView,
  initialSize: PaintSize,
  load: FieldModuleLoader,
): Painter {
  let view = initial
  let size = initialSize
  let palette = view.palette
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(paletteById(palette).stops))
  const grid = new HeatGrid(BAR_UNITS, MAX_SPANS)
  const cut = new Cutoffs()
  let series: FieldSeries | null = null
  /** 取历史期间到的实时根先排着，历史回来后按顺序进来。 */
  let queued: Bar[] | null = []
  /** 往前补历史：正在补、数据源没有更早的了。 */
  const older = { busy: false, exhausted: false }
  /** 「现在」：最后一根的右边（视图时间）；还没有根时是 0。 */
  const now = () => {
    const last = series?.lastIndex
    return last === null || last === undefined ? 0 : (last + 1) * BAR_UNITS
  }
  const nav = new HeatNavigator(now)
  let plot = { width: 0, height: 0, axis: 0 }
  /** 价格方向按数据铺过没有（第一次取到数据、重取之后各铺一次；之后用户怎么缩放就是怎么样）。 */
  let fitted = false
  let lastDraw = 0
  let legendKey = ''
  let legendAt = -Infinity
  let projector: { camera: HeatCamera; width: number; height: number; value: GroundProjector } | null = null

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

  /** 整串重画进格子（第一次取到、补了历史、改了算法参数）。 */
  const rewrite = () => {
    grid.clear()
    cut.reset()
    if (!series) return
    series.columns.forEach((column, offset) => writeColumn(grid, series!.origin + offset, column))
    report({ ready: series.lastIndex !== null })
    env.invalidate()
  }

  const apply = (bar: Bar) => {
    if (!series) return
    const index = series.update(bar)
    if (index === null) return
    writeColumn(grid, index, series.at(index)!)
    report({ ready: true })
    env.invalidate()
  }

  const request = () => ({ symbol: env.symbol, interval: view.field.interval })
  let loading = new AbortController()
  const reload = async () => {
    loading.abort()
    loading = new AbortController()
    const { signal } = loading
    queued ??= []
    older.exhausted = false
    report({ history: 'loading' })
    try {
      const [module, bars] = await Promise.all([load(), env.feed.getBars({ ...request(), limit: PAGE_BARS, signal })])
      if (signal.aborted) return
      series?.dispose()
      series = new FieldSeries(module, paramsOf(view))
      series.reset(bars)
      fitted = false
      const pending = queued ?? []
      queued = null
      for (const bar of pending) series.update(bar)
      rewrite()
      report({ history: 'ready' })
    } catch {
      if (!signal.aborted) report({ history: 'error' })
    }
  }

  // 先订再拉：历史回来之前到的实时根排着，不重不漏。
  const stopBars = env.feed.subscribeBars(
    request(),
    (bar) => {
      if (queued) queued.push(bar)
      else apply(bar)
    },
    (connected) => report({ live: connected }),
    () => void reload(),
  )
  void reload()

  /** 看到了最早一根的左边：往前补一页（一次只补一页，到上限或数据源没有了就停）。 */
  const loadOlder = (left: number) => {
    const first = series?.columns[0]
    if (!series || !first || older.busy || older.exhausted || series.columns.length >= MAX_BARS) return
    if (left >= series.origin * BAR_UNITS) return
    older.busy = true
    const { signal } = loading
    const limit = Math.min(PAGE_BARS, MAX_BARS - series.columns.length)
    env.feed.getBars({ ...request(), end: first.bar.time - 1, limit, signal }).then(
      (bars) => {
        older.busy = false
        if (signal.aborted || !series) return
        if (series.prepend(bars) === 0) older.exhausted = true
        else rewrite()
      },
      () => {
        older.busy = false
        older.exhausted = true
      },
    )
  }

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

  return {
    view(next) {
      const before = view
      view = next as HeatmapView
      if (view.mode !== before.mode) nav.dropDrags()
      if (view.palette !== palette) {
        palette = view.palette
        layer.setPalette(heatLut(paletteById(palette).stops))
      }
      const { wickWeight, window, valueArea } = view.field
      const was = before.field
      if (series && (wickWeight !== was.wickWeight || window !== was.window || valueArea !== was.valueArea)) {
        series.configure(paramsOf(view))
        rewrite()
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
      const time = env.now()
      const dt = lastDraw ? time - lastDraw : 0
      lastDraw = time
      report({ gpuError: env.gpu.error() })
      const g = env.canvas.getContext('2d')!
      g.setTransform(1, 0, 0, 1, 0, 0)
      g.clearRect(0, 0, env.canvas.width, env.canvas.height)
      g.setTransform(size.ratio, 0, 0, size.ratio, 0, 0)
      const levelPrice = view.tick * view.step
      const last = series?.lastIndex ?? null
      const newest = last === null ? undefined : series!.at(last)
      const closeLevel = newest ? newest.bar.close / levelPrice : null
      const middle = nav.viewport.center ?? closeLevel ?? 0
      const snap = (css: number) => Math.max(0, Math.floor(css * size.ratio) / size.ratio)
      const deep = view.mode === '3d'
      const axisWidth = deep
        ? 0
        : priceAxisWidth(g, view.font, (Math.abs(middle) * levelPrice * 10).toFixed(view.decimals))
      plot = {
        width: snap(size.width - axisWidth),
        height: snap(size.height - (deep ? 0 : TIME_AXIS_HEIGHT)),
        axis: axisWidth,
      }
      if (!fitted && series && newest && plot.height > 0) {
        nav.viewport = fitPrice(nav.viewport, series, levelPrice, plot.height)
        fitted = true
      }
      if (closeLevel !== null && Number.isFinite(closeLevel)) {
        const next = followPrice(nav.viewport, closeLevel, plot.height, dt)
        if (next !== nav.viewport) {
          nav.viewport = next
          env.invalidate()
        }
      }
      if (!series || !newest || nav.viewport.center === null || plot.width <= 0 || plot.height <= 0) return
      const right = now()
      const window = visibleWindow(nav.viewport, right, plot.height)
      const unitsPerPx = nav.viewport.span / plot.width
      loadOlder(window.left)
      cut.update(
        grid,
        null,
        window,
        Math.min(window.right, right),
        [view.lowerPercentile, view.upperPercentile],
        time,
        dt,
      )
      reportLegend(time, {
        heat: view.heatmap && cut.seeded ? { lower: cut.lower, upper: cut.upper } : null,
        bubbles: null,
      })
      const view3d = deep ? (nav.camera ?? nav.homeCamera(plot)) : null
      const xOf = (at: number) => ((at - window.left) / (window.right - window.left)) * plot.width
      const axis = barAxis(series, view.field.interval)
      const steps = profileSteps(series, window.left, window.right)
      const lines = [view.colors.poc, view.colors.valueArea, view.colors.valueArea]
      layer.update({
        width: plot.width,
        height: plot.height,
        ...window,
        lower: cut.lower,
        upper: cut.upper,
        grids: view.heatmap ? [grid] : [],
        extend: null,
        rects: deep
          ? []
          : [
              ...gridRects(window, plot, axis.every(unitsPerPx), xOf, size.ratio),
              ...stepRects(steps, lines, window, plot, size.ratio, xOf),
            ],
        bubbles: [],
        background: view.colors.background,
        buy: view.colors.buy,
        sell: view.colors.sell,
        camera: view3d,
        paths: deep ? stepPaths(steps, lines, window) : [],
        now: null,
        clock: time,
      })
      env.gpu.draw(layer, g, plot.width, plot.height, size.ratio)
      if (view3d) {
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
          now: right,
          project: projector.value.project,
          eye: projector.value.eye,
          target: { x: view3d.target.x * plot.width, z: -view3d.target.z * plot.height },
          labels: null,
          names: view.names,
          ratio: size.ratio,
          timeAxis: axis,
        })
        return
      }
      const marks: AxisMark[] = []
      if (newest.poc !== null) marks.push({ level: newest.poc, name: view.fieldNames.poc, fill: view.colors.poc })
      if (newest.valueArea) {
        marks.push({ level: newest.valueArea[1], name: view.fieldNames.valueHigh, fill: view.colors.valueArea })
        marks.push({ level: newest.valueArea[0], name: view.fieldNames.valueLow, fill: view.colors.valueArea })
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
        now: null,
        labels: null,
        names: view.names,
        depth: null,
        volume: view.volume ? barVolumes(series, window.left, window.right, unitsPerPx, xOf) : null,
        volumeMode: 'total',
        volumeByDelta: false,
        lastPrice: view.lastPrice ? newest.bar.close : null,
        cvd: null,
        crosshair: nav.panning ? null : nav.crosshair,
        timeAxis: axis,
        marks,
      })
    },
    dispose() {
      loading.abort()
      stopBars()
      series?.dispose()
      series = null
      layer.dispose()
    },
  }
}
