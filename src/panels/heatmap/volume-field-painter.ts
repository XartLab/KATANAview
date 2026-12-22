// SPDX-License-Identifier: AGPL-3.0-only
import { HEAT_TILE_COLUMNS, HeatGrid, heatLut, type Bar } from '@katanaview/chart'
import { HeatmapLayer } from '@katanaview/chart/gpu'
import type { VolumeFieldModule } from '@katanaview/volume-field'
import { formatDate, formatDateTime, formatHourMinute, formatMonthDayMinute, sameDay } from '../../time/format'
import type { PaintInput, PaintSize, Painter, PainterEnv } from '../kit/paint/paint-protocol'
import { drawOverlay, drawTicks3d, type AxisMark, type TimeAxis, type VolumeBar } from './heatmap-draw'
import {
  Cutoffs,
  FrameClock,
  GroundCache,
  HeatmapReporter,
  VOLUME_BIN_PX,
  beginFrame,
  plotHeight,
} from './heatmap-frame'
import { gridRects, stepPaths, stepRects } from './heatmap-lines'
import { HeatNavigator } from './heatmap-navigation'
import { HEATMAP_LIVE, type HeatmapView } from './heatmap-view'
import { MAX_PX_PER_LEVEL, MIN_PX_PER_LEVEL, clamp, followPrice, visibleWindow } from './heatmap-viewport'
import { paletteById } from './palettes'
import {
  BAR_UNITS,
  FieldSeries,
  ascending,
  fitPrice,
  fits,
  pickStep,
  profileSteps,
  visibleBars,
  writeColumn,
  type FieldColumn,
  type FieldParams,
} from './volume-field-data'

// 热力图「成交量场」数据源在画图 Worker 里的那一半（#2819）：按「K 线周期」取 K 线、逐根算成列，2D / 3D 共用挂单的地形。
// 怎么算、怎么挑档、为什么这样，见 packages/volume-field/README.md。

/** 第一次取几根、往前一页补几根：跟图表的 loadUntil 一页一样（packages/chart/src/data/datafeed.ts 的 HISTORY_PAGE）。 */
const PAGE_BARS = 1000
/** 最多留几根（往前补与实时追加都管）：比视图最多看的 3600 根（heatmap-viewport 的 MAX_SPAN）多一点。 */
const MAX_BARS = 4096
/** 根序号不按段对齐，4096 根最多横跨 33 段。 */
const MAX_SPANS = Math.ceil(MAX_BARS / HEAT_TILE_COLUMNS) + 1
/** 时间刻度至少隔多少像素：根的时刻是 HH:MM 或 MM-DD HH:MM，比挂单带毫秒的标签短。 */
const BAR_TICK_GAP = 80
const BAR_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000]

export type FieldModuleLoader = () => Promise<VolumeFieldModule>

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

export function createVolumeFieldPainter(
  env: PainterEnv,
  initial: HeatmapView,
  initialSize: PaintSize,
  load: FieldModuleLoader,
  // 动画（颜色上下限的平滑、价格跟随）用墙上时间：回放暂停时数据的时钟不走，画面也得停稳。
  clock: () => number = () => performance.now(),
): Painter {
  let view = initial
  let size = initialSize
  let palette = view.palette
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(paletteById(palette).stops))
  const grid = new HeatGrid(BAR_UNITS, MAX_SPANS)
  const cut = new Cutoffs()
  let series: FieldSeries | null = null
  /** 在用的合并档位（最小变动价位的倍数）：手选的，或自动时按 K 线挑的。 */
  let step = view.field.grouping ?? 1
  /** 取历史期间到的实时根先排着，历史回来后按顺序进来。 */
  let queued: Bar[] | null = []
  /** 往前补历史：正在补、数据源没有更早的了。 */
  const older = { busy: false, exhausted: false }
  /** 「现在」：最后一根的右边（视图时间）；还没有根时是 0。 */
  const now = () => {
    const last = series?.lastIndex
    return last === null || last === undefined ? 0 : (last + 1) * BAR_UNITS
  }
  /** 没画全的那几列（写进格子以后量没全进去）；提示的根数就是它的个数。 */
  const unfinished = new Set<number>()
  const put = (index: number, column: FieldColumn) => {
    if (writeColumn(grid, index, column)) unfinished.delete(index)
    else unfinished.add(index)
  }
  const nav = new HeatNavigator(now)
  let plot = { width: 0, height: 0, axis: 0 }
  /** 价格方向按数据铺过没有（取到数据、重取、切回自动档之后各铺一次；之后用户怎么缩放就是怎么样）。 */
  let fitted = false
  const frames = new FrameClock()
  const ground = new GroundCache()
  const reporter = new HeatmapReporter(env, nav.viewport)
  const report = reporter.report.bind(reporter)

  const auto = () => view.field.grouping === null
  const levelPrice = () => view.tick * step
  const paramsOf = (): FieldParams => ({
    levelPrice: levelPrice(),
    wickWeight: view.field.wickWeight,
    window: view.field.window,
    valueArea: view.field.valueArea,
  })

  /** 整串重画进格子（取到、补了历史、换了档或算法参数）。 */
  const rewrite = () => {
    grid.clear()
    cut.reset()
    unfinished.clear()
    if (!series) return
    series.columns.forEach((column, offset) => put(series!.origin + offset, column))
    const ready = series.lastIndex !== null
    report({ ready, step: ready ? step : null, clipped: unfinished.size })
    env.invalidate()
  }

  /** 换档，只重算不重取；画面的价格范围不变（中心与每档像素按新旧档价换算）。真换了返回 true（已整串重画）。 */
  const restep = (next: number): boolean => {
    step = next
    if (!series || series.levelPrice === levelPrice()) return false
    const ratio = series.levelPrice / levelPrice()
    const { center, pxPerLevel } = nav.viewport
    nav.viewport = {
      ...nav.viewport,
      center: center === null ? null : center * ratio,
      pxPerLevel: clamp(pxPerLevel / ratio, MIN_PX_PER_LEVEL, MAX_PX_PER_LEVEL),
    }
    series.configure(paramsOf())
    rewrite()
    return true
  }

  /** 自动档时新来的根（补的历史、实时）放不进现在这一档：往粗里换。 */
  const ensureFits = () =>
    series !== null &&
    auto() &&
    !fits(series.bars, series.origin, levelPrice()) &&
    restep(pickStep(series.bars, series.origin, view.tick, null, step))

  const apply = (bar: Bar) => {
    if (!series) return
    try {
      const origin = series.origin
      const index = series.update(bar)
      if (index === null) return
      // 到了 MAX_BARS 丢掉的最老那几根，格子里也清掉。
      for (let dropped = origin; dropped < series.origin; dropped += 1) {
        grid.blank(dropped)
        unfinished.delete(dropped)
      }
      if (!ensureFits()) put(index, series.at(index)!)
      cut.touch()
      report({ ready: true, step, clipped: unfinished.size })
      env.invalidate()
    } catch {
      report({ history: 'error' })
    }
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
      const [module, fetched] = await Promise.all([
        load(),
        env.feed.getBars({ ...request(), limit: PAGE_BARS, signal }),
      ])
      if (signal.aborted) return
      const bars = ascending(fetched).slice(-MAX_BARS)
      step = auto()
        ? pickStep(bars, 0, view.tick, { count: visibleBars(nav.viewport.span), height: plotHeight(size, view) })
        : view.field.grouping!
      series?.dispose()
      series = new FieldSeries(module, paramsOf(), MAX_BARS)
      series.reset(bars)
      fitted = false
      const pending = queued ?? []
      queued = null
      for (const bar of pending) series.update(bar)
      if (!ensureFits()) rewrite()
      report({ history: 'ready' })
    } catch {
      if (signal.aborted) return
      // 照图表包 datafeed.ts 的 resetData：排着的实时根交给现有的场（有的话），不再排；状态报错，主体显示出来。
      const pending = queued ?? []
      queued = null
      for (const bar of pending) apply(bar)
      report({ history: 'error' })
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
        else if (!ensureFits()) rewrite()
      },
      () => {
        older.busy = false
        // 被重取中止的不算数据源没有了。
        if (!signal.aborted) older.exhausted = true
      },
    )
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
      const { grouping, wickWeight, window, valueArea } = view.field
      const was = before.field
      if (grouping === null && (was.grouping !== null || view.tick !== before.tick)) {
        // 切回自动、换了最小价位：下一帧按 K 线重挑、重新铺开。
        fitted = false
        env.invalidate()
      } else if (grouping !== null && (grouping !== was.grouping || view.tick !== before.tick)) restep(grouping)
      if (series && (wickWeight !== was.wickWeight || window !== was.window || valueArea !== was.valueArea)) {
        series.configure(paramsOf())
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
      const time = clock()
      const dt = frames.tick(time)
      report({ gpuError: env.gpu.error() })
      const last = series?.lastIndex ?? null
      const newest = last === null ? undefined : series!.at(last)
      const middle = nav.viewport.center === null ? (newest?.bar.close ?? 0) : nav.viewport.center * levelPrice()
      const frame = beginFrame(env, size, view, middle)
      const { g, deep } = frame
      plot = frame.plot
      if (!fitted && series && newest && plot.height > 0) {
        if (auto()) {
          const fit = { count: visibleBars(nav.viewport.span), height: plot.height }
          restep(pickStep(series.bars, series.origin, view.tick, fit))
        }
        nav.viewport = fitPrice(nav.viewport, series, levelPrice(), plot.height)
        report({ pxPerLevel: nav.viewport.pxPerLevel })
        fitted = true
      }
      const price = levelPrice()
      const closeLevel = newest ? newest.bar.close / price : null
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
      const ranks = [view.lowerPercentile, view.upperPercentile] as const
      if (!cut.update(grid, null, window, Math.min(window.right, right), ranks, time, dt)) env.invalidate()
      reporter.legend(view, time, {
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
        background: view.colors.light ? paletteById(palette).stops[0][1] : view.colors.background,
        buy: view.colors.buy,
        sell: view.colors.sell,
        camera: view3d,
        paths: deep ? stepPaths(steps, lines, window) : [],
        now: null,
        clock: time,
      })
      env.gpu.draw(layer, g, plot.width, plot.height, size.ratio)
      if (view3d) {
        drawTicks3d(g, {
          ...ground.get(view3d, plot),
          width: plot.width,
          height: plot.height,
          window,
          levelPrice: price,
          decimals: view.decimals,
          colors: view.colors,
          font: view.font,
          now: right,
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
        levelPrice: price,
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
      reporter.dispose()
      layer.dispose()
    },
  }
}
