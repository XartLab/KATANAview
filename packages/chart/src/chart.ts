import { applyBarUpdate, heikinAshi, inferPrecision, normalizeBars, prependBars } from './model/bars'
import { builtinPrimitives } from './primitives/builtins'
import { approach, Fader, Fling, frameDt, MOTION, Tween, VelocityTracker } from './motion/motion'
import { layoutPanes, MAIN_STRETCH, paneAt, resizePanes, separatorAt, STUDY_STRETCH, type PaneBox } from './model/panes'
import { PriceScale, type PriceScaleOptions } from './model/price-scale'
import type { ChartPrimitive, PrimitiveHit } from './primitives/primitive'
import { priceLine, type PriceLine, type PriceLineInput } from './primitives/price-line'
import { formatValue } from './render/format'
import { lastPriceColor, tickCandidates, type Crosshair, type Frame, type Layout, type PaneView } from './render/frame'
import { drawMain } from './render/main-layer'
import { drawOverlay } from './render/overlay-layer'
import { axisWidthFor, pillFont } from './render/price-labels'
import { computeStudy, studyDef } from './studies/registry'
import { emptyOutput, type StudyDef, type StudyInputs, type StudyOutput } from './studies/types'
import { TimeMarks } from './model/time-ticks'
import { TimeScale } from './model/time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartMouseEvent, type ChartOptions, type CrosshairEvent, type DeepPartial } from './model/types'
import { wheelAction, wheelPixels, WheelResidue } from './view/wheel'

// createChart：把引擎挂到一个 DOM 容器上。两层 canvas（主层 + 十字线层），按设备像素比清晰绘制；
// 交互照 TradingView：拖图平移（竖直拖动转手动价格轴）、滚轮以光标为中心缩放、拖价格轴拉伸、拖时间轴缩放、
// 双击价格轴回自动、双击时间轴复位。指标：叠加的画在主图，其余每个一格副图（照 lightweight-charts 的窗格：
// 伸缩系数分高度、拖分隔线调高度、每格自己的价格轴）。
// 动效照 OpenMarket（参数见 motion.ts）：拖动惯性、以最新 K 线为锚的滚轮缩放缓动、价格轴自动缩放缓动、
// 实时 K 线补间、刻度淡入淡出、补历史淡入、现价数字滚动、线类图脉冲、换图型交叉淡化、程序滚动补间。
// 只在有东西在动时逐帧画，停下就不画。

export type VisibleRangeEvent = { from: number; to: number; count: number }

/** 图上的一个指标实例：type 是注册表 id，inputs 只需给与默认值不同的项。 */
export type StudySpec = { id: string; type: string; inputs?: StudyInputs; visible?: boolean }

/** 窗格位置（相对图表顶部，CSS 像素），给外面摆图例用。主图 id 是 main，副图 id 是指标实例 id。 */
export type PaneInfo = { id: string; top: number; height: number }

/** 某一根上指标各条线的读数（图例用）：text 已按这格的格式排好。 */
export type StudyReadout = {
  id: string
  pane: string
  values: { key: string; title: string; color: string; text: string }[]
  /** 数据源缺这个指标要的字段（如主动买入量），所以没有输出。 */
  missing: 'buyVolume' | null
}

export type ChartApi = {
  readonly element: HTMLElement
  setData(bars: readonly Bar[]): void
  /** 往左补历史，返回实际补了几根。 */
  prependData(bars: readonly Bar[]): number
  update(bar: Bar): void
  bars(): readonly Bar[]
  applyOptions(patch: DeepPartial<ChartOptions>): void
  options(): ChartOptions
  subscribeCrosshair(listener: (event: CrosshairEvent) => void): () => void
  subscribeVisibleRange(listener: (event: VisibleRangeEvent) => void): () => void
  scrollBars(bars: number): void
  zoom(factor: number): void
  scrollToRealtime(): void
  resetView(): void
  fitContent(): void
  setAutoScale(on: boolean): void
  /** 整份替换图上的指标；参数没变的不重算。注册表里没有的 type 忽略。 */
  setStudies(specs: readonly StudySpec[]): void
  panes(): readonly PaneInfo[]
  subscribePanes(listener: (panes: readonly PaneInfo[]) => void): () => void
  /** index 为 null 时读最新一根。 */
  studyReadout(index: number | null): StudyReadout[]
  screenshot(): HTMLCanvasElement
  remove(): void

  // 坐标与范围（照 lightweight-charts）：y 相对窗格顶边，x 相对图表左边，单位 CSS 像素；逻辑序号可带小数、可超出数据（未来区域）。
  /** 价格 → 窗格里的 y；pane 默认主图，没有这格返回 null。 */
  priceToCoordinate(price: number, pane?: string): number | null
  coordinateToPrice(y: number, pane?: string): number | null
  logicalToCoordinate(logical: number): number
  coordinateToLogical(x: number): number
  /** 时间要正好是某根 K 线的开盘时间才有坐标，否则 null。 */
  timeToCoordinate(time: number): number | null
  /** x 处那根 K 线的开盘时间；那里没有 K 线返回 null。 */
  coordinateToTime(x: number): number | null
  /** 可见范围：左右边缘的逻辑序号；没有数据时 null。 */
  visibleLogicalRange(): { from: number; to: number } | null
  setVisibleLogicalRange(range: { from: number; to: number }): void
  /** 可见范围：第一根、最后一根可见 K 线的开盘时间；没有数据时 null。 */
  visibleTimeRange(): { from: number; to: number } | null
  /** 让第一根到最后一根可见的正好是开盘时间落在 from、to 之间的那些 K 线。 */
  setVisibleTimeRange(range: { from: number; to: number }): void
  subscribeClick(listener: (event: ChartMouseEvent) => void): () => void
  subscribeDblClick(listener: (event: ChartMouseEvent) => void): () => void

  /** 挂一个可画层（见 primitive.ts），返回摘掉它的函数。 */
  attachPrimitive(primitive: ChartPrimitive): () => void
  /** 加一条价格线（委托、持仓、告警等），返回可改、可删的句柄。 */
  createPriceLine(options: PriceLineInput): PriceLine
}

const AXIS_HEIGHT = 28
const MIN_AXIS_WIDTH = 56
const VERTICAL_DEAD_ZONE = 6
/** 触控板横滑停下后，价格轴的包络再多保持多久（毫秒）：横滑的事件是一阵一阵来的，中间不松开。 */
const WHEEL_PAN_HOLD_MS = 200
/** 回到最新按钮：离价格轴、时间轴各 12px（照 TradingView 放在主图右下角）。 */
const LATEST_BUTTON = { size: 28, gap: 12 }
const STUDY_SCALE: PriceScaleOptions = { mode: 'normal', inverted: false, autoScale: true, marginTop: 0.1, marginBottom: 0.1 }
const BAR_PLOTS = new Set(['histogram', 'columns'])

type Drag =
  | { kind: 'pan'; pane: number; x: number; y: number; dy: number; vertical: boolean; moved: boolean }
  | { kind: 'price'; pane: number; x: number; y: number }
  | { kind: 'time'; x: number; y: number }
  | { kind: 'separator'; index: number; y: number; stretches: number[]; heights: number[] }

type Region = 'pane' | 'price' | 'time' | 'corner' | 'separator'

type StudyState = { spec: StudySpec; def: StudyDef; key: string; output: StudyOutput | null }
type PaneState = { id: string; price: PriceScale; stretch: number; box: PaneBox; study: StudyState | null }

/** 按时间找 K 线序号（升序二分），找不到返回 -1。 */
function indexOfTime(bars: readonly Bar[], time: number): number {
  let low = 0
  let high = bars.length - 1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (bars[mid].time === time) return mid
    if (bars[mid].time < time) low = mid + 1
    else high = mid - 1
  }
  return -1
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const lerpBar = (from: Bar, to: Bar, t: number): Bar => ({
  ...to,
  open: lerp(from.open, to.open, t),
  high: lerp(from.high, to.high, t),
  low: lerp(from.low, to.low, t),
  close: lerp(from.close, to.close, t),
  volume: lerp(from.volume, to.volume, t),
})

/** 可见范围（含未来的逻辑序号）里各条线的最低最高，叠加指标并进主图、副图自己用。 */
function studyExtent(output: StudyOutput, from: number, to: number, range: { low: number; high: number }) {
  for (const plot of output.plots) {
    const offset = plot.offset ?? 0
    for (let target = from; target <= to; target++) {
      const value = plot.values[target - offset]
      if (value === null || value === undefined) continue
      if (value < range.low) range.low = value
      if (value > range.high) range.high = value
    }
    if (BAR_PLOTS.has(plot.kind)) { range.low = Math.min(range.low, 0); range.high = Math.max(range.high, 0) }
  }
}

export function createChart(container: HTMLElement, initial: DeepPartial<ChartOptions> = {}): ChartApi {
  let options = mergeOptions(DEFAULT_OPTIONS, initial)
  let raw: Bar[] = []
  let display: Bar[] = []
  let precision = 2
  const time = new TimeScale(options.timeScale)
  const price = new PriceScale(options.priceScale)
  const layout: Layout = { width: 0, height: 0, paneWidth: 0, paneHeight: 0, axisWidth: MIN_AXIS_WIDTH, axisHeight: AXIS_HEIGHT, dpr: 1 }
  let studies: StudyState[] = []
  const mainPane: PaneState = { id: 'main', price, stretch: MAIN_STRETCH, box: { top: 0, height: 0 }, study: null }
  let panes: PaneState[] = [mainPane]
  let crosshair: Crosshair | null = null
  let hoverSeparator = -1
  let drag: Drag | null = null
  let frameRequest = 0
  let dirtyMain = true
  let lastRange = ''
  let lastPanes = ''
  // 动效状态
  const fling = new Fling()
  const tracker = new VelocityTracker()
  let zoomTarget: number | null = null
  let scroll: Tween | null = null
  const residue = new WheelResidue()
  let wheelPanAt = -Infinity
  let ctrlHeld = false
  const windows = /win/i.test((navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData?.platform || navigator.platform || '')
  let candle: { from: Bar; to: Bar; start: number; duration: number } | null = null
  let shown: Bar[] = []
  let reveal: { before: number; start: number } | null = null
  let labelColor: { color: string; from: string | null; start: number } | null = null
  // 可画层：内置的（极值、最高最低、动量箭头、脉冲）先挂上，外部的经 attachPrimitive 往后加。
  let primitives: ChartPrimitive[] = builtinPrimitives()
  /** 鼠标下面命中的可画层（悬停时的鼠标样式、单击 / 双击事件的 hovered）。 */
  let hovered: PrimitiveHit | null = null
  let ghost: { canvas: HTMLCanvasElement; start: number } | null = null
  let snapScales = true
  let snapTicks = true
  let lastFrameAt = 0
  const priceFaders = new Map<string, Fader<number>>()
  const timeFader = new Fader<{ time: number; label: string }>()
  const marks = new TimeMarks()
  const crosshairListeners = new Set<(event: CrosshairEvent) => void>()
  const clickListeners = new Set<(event: ChartMouseEvent) => void>()
  const dblClickListeners = new Set<(event: ChartMouseEvent) => void>()
  /** 这次按下之后有没有挪过（挪过 3px 以上的松手不算单击）。 */
  let press: { x: number; y: number; moved: boolean } | null = null
  const rangeListeners = new Set<(event: VisibleRangeEvent) => void>()
  const paneListeners = new Set<(panes: readonly PaneInfo[]) => void>()

  const root = document.createElement('div')
  root.className = 'kv-chart'
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none'
  const main = document.createElement('canvas')
  const overlay = document.createElement('canvas')
  for (const canvas of [main, overlay]) { canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'; root.append(canvas) }
  overlay.style.cursor = 'crosshair'
  // 回到最新：最新一根滚出视野时在主图右下角淡入，点了平滑滚回去（照 TradingView 的「滚动到最新的 K 线」）。
  const latest = document.createElement('button')
  latest.type = 'button'
  latest.title = '回到最新'
  latest.setAttribute('aria-label', '回到最新')
  latest.tabIndex = -1
  latest.innerHTML = '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 4l4 4-4 4M8.5 4l4 4-4 4"/></svg>'
  latest.style.cssText = `position:absolute;width:${LATEST_BUTTON.size}px;height:${LATEST_BUTTON.size}px;padding:0;display:grid;place-items:center;border-radius:50%;cursor:pointer;opacity:0;transform:scale(.85);pointer-events:none;transition:opacity 180ms cubic-bezier(.22,1,.36,1),transform 180ms cubic-bezier(.22,1,.36,1),filter 120ms`
  root.append(latest)
  let latestShown = false
  container.append(root)
  const mainCtx = main.getContext('2d')!
  const overlayCtx = overlay.getContext('2d')!

  const studyPrecision = (state: StudyState) => state.def.precision ?? precision
  const paneFormat = (pane: PaneState) => pane.study
    ? (value: number) => formatValue(value, studyPrecision(pane.study!))
    : (value: number) => price.format(value, precision)

  function paneViews(): PaneView[] {
    return panes.map((pane) => ({
      id: pane.id,
      top: pane.box.top,
      height: pane.box.height,
      price: pane.price,
      format: paneFormat(pane),
      main: pane.study === null,
      studies: (pane.study ? [pane.study] : studies.filter((state) => state.def.overlay))
        .map((state) => ({ id: state.spec.id, output: state.output ?? emptyOutput(), visible: state.spec.visible !== false })),
    }))
  }

  /** 这一帧的刻度，带淡入淡出。百分比坐标的刻度随基准变，不做淡入淡出。 */
  function fadedTicks(base: Frame, now: number): Frame['ticks'] {
    const raw = tickCandidates(base)
    const instant = snapTicks
    snapTicks = false
    for (const id of priceFaders.keys()) if (!panes.some((pane) => pane.id === id)) priceFaders.delete(id)
    const priceTicks = panes.map((pane, index) => {
      let fader = priceFaders.get(pane.id)
      if (!fader) { fader = new Fader<number>(); priceFaders.set(pane.id, fader) }
      fader.sync(raw.price[index].map((value) => [String(value), value] as const), now, instant || pane.price.mode === 'percent')
      return fader.entries(now).map((entry) => ({ price: entry.value, alpha: entry.alpha }))
    })
    timeFader.sync(raw.time.map((tick) => [String(tick.time), { time: tick.time, label: tick.label }] as const), now, instant)
    const timeTicks = timeFader.entries(now).flatMap((entry) => {
      const index = indexOfTime(shown, entry.value.time)
      return index < 0 ? [] : [{ index, label: entry.value.label, alpha: entry.alpha }]
    })
    return { price: priceTicks, time: timeTicks }
  }

  const ticksMoving = (now: number) => timeFader.active(now) || [...priceFaders.values()].some((fader) => fader.active(now))

  function frame(now = performance.now(), withTicks = false): Frame {
    const base: Frame = {
      bars: shown, time, price, options, precision, layout, now: Date.now(), clock: now, panes: paneViews(), marks, primitives,
      last: display[display.length - 1],
      reveal: reveal ? { before: reveal.before, alpha: 1 - Math.min(1, (now - reveal.start) / MOTION.prependRevealMs) } : undefined,
      labelFade: labelColor?.from ? { from: labelColor.from, progress: Math.min(1, (now - labelColor.start) / MOTION.labelCrossfadeMs) } : undefined,
    }
    return withTicks ? { ...base, ticks: fadedTicks(base, now) } : base
  }

  function rebuildDisplay() {
    display = options.seriesType === 'heikinAshi' ? heikinAshi(raw) : raw
    precision = options.precision ?? inferPrecision(raw)
    shown = candle ? [...display] : display
  }

  /** 实时 K 线补间照 OpenMarket：只有 1 秒周期在同一根被更新时，开高低收 200ms 线性滑过去；其他周期直接到位。 */
  function tweenLastBar(previous: Bar | undefined, now: number) {
    const target = display[display.length - 1]
    if (options.intervalMs !== 1000 || !previous || !target || previous.time !== target.time) { candle = null; shown = display; return }
    candle = { from: previous, to: target, start: now, duration: MOTION.liveCandle1sMs }
    shown = [...display]
    shown[shown.length - 1] = previous
  }

  function stepCandle(now: number): boolean {
    if (!candle) return false
    const p = Math.min(1, (now - candle.start) / candle.duration)
    shown[shown.length - 1] = lerpBar(candle.from, candle.to, p)
    if (p >= 1) { candle = null; shown = display; return false }
    return true
  }

  /** 用户一动手，程序性的动画都停（照 TradingView / OpenMarket：最新的意图优先）。 */
  function stopMotion() {
    fling.stop()
    scroll = null
  }

  /** 数据变了：指标全部标记重算（在下一帧或读数时算）。 */
  function dataChanged() {
    for (const state of studies) state.output = null
  }

  function ensureStudies() {
    for (const state of studies) if (state.output === null) state.output = computeStudy(state.def, raw, state.spec.inputs)
  }

  function rebuildPanes() {
    const previous = new Map(panes.map((pane) => [pane.id, pane]))
    panes = [mainPane, ...studies.filter((state) => !state.def.overlay).map((state): PaneState => {
      const kept = previous.get(state.spec.id)
      return kept ? { ...kept, study: state } : { id: state.spec.id, price: new PriceScale(STUDY_SCALE), stretch: STUDY_STRETCH, box: { top: 0, height: 0 }, study: state }
    })]
    placePanes()
  }

  function placePanes() {
    const boxes = layoutPanes(panes.map((pane) => pane.stretch), layout.paneHeight)
    panes.forEach((pane, index) => { pane.box = boxes[index]; pane.price.setHeight(pane.box.height) })
  }

  function measureAxis() {
    if (display.length === 0) return MIN_AXIS_WIDTH
    mainCtx.font = pillFont(options.font, layout.dpr)
    const samples = ['00:00:00', price.format(display[display.length - 1].close, precision)]
    for (const pane of panes) {
      const format = paneFormat(pane)
      samples.push(format(pane.price.priceAt(0)), format(pane.price.priceAt(pane.box.height)))
    }
    const widest = Math.max(...samples.map((text) => mainCtx.measureText(text).width)) / layout.dpr
    return Math.max(MIN_AXIS_WIDTH, axisWidthFor(widest))
  }

  /**
   * 画布尺寸按设备像素对齐（照 lightweight-charts 的 device-pixel-content-box）：浏览器告诉我们这块区域正好占多少个物理像素，
   * 画布就开多大，不再被拉伸重采样。175%、125% 这类非整数缩放下文字和 1px 线才清楚。
   */
  function relayout(device?: { width: number; height: number }) {
    const rect = root.getBoundingClientRect()
    layout.dpr = window.devicePixelRatio || 1
    // 浏览器给的物理像素只用来修正取整误差；跟「CSS 尺寸 × 缩放」差得多（比如模拟缩放时它按 1 倍报）就不信它。
    const fit = (reported: number | undefined, css: number) => reported !== undefined && Math.abs(reported - css * layout.dpr) <= 2 ? reported : Math.round(css * layout.dpr)
    const width = fit(device?.width, rect.width)
    const height = fit(device?.height, rect.height)
    layout.width = Math.max(0, width / layout.dpr)
    layout.height = Math.max(0, height / layout.dpr)
    for (const canvas of [main, overlay]) {
      if (canvas.width !== width) canvas.width = width
      if (canvas.height !== height) canvas.height = height
    }
    applyAxisWidth(layout.axisWidth)
  }

  function applyAxisWidth(width: number) {
    layout.axisWidth = width
    layout.paneWidth = Math.max(0, layout.width - width)
    layout.paneHeight = Math.max(0, layout.height - AXIS_HEIGHT)
    time.setWidth(layout.paneWidth)
    placePanes()
  }

  function fitPanes(how: 'snap' | 'ease') {
    const { from, to } = time.visibleRange()
    if (to < from) return
    const future = Math.ceil(time.indexAt(layout.paneWidth) - 0.5)
    const closeOnly = ['line', 'lineMarkers', 'step', 'area', 'baseline', 'columns'].includes(options.seriesType)
    const range = { low: Infinity, high: -Infinity }
    for (let index = from; index <= to; index++) {
      const bar = shown[index]
      range.high = Math.max(range.high, closeOnly ? bar.close : bar.high)
      range.low = Math.min(range.low, closeOnly ? bar.close : bar.low)
    }
    for (const state of studies) if (state.def.overlay && state.spec.visible !== false && state.output) studyExtent(state.output, from, future, range)
    primitiveExtent('main', from, to, range)
    price.autoFit(range.low, range.high, display[from].close, how)
    for (const pane of panes) {
      if (!pane.study?.output) continue
      const own = { low: Infinity, high: -Infinity }
      if (pane.study.spec.visible !== false) {
        studyExtent(pane.study.output, from, future, own)
        for (const level of pane.study.output.levels) { own.low = Math.min(own.low, level.value); own.high = Math.max(own.high, level.value) }
      }
      primitiveExtent(pane.id, from, to, own)
      if (Number.isFinite(own.low) && Number.isFinite(own.high)) pane.price.autoFit(own.low, own.high, own.low, how)
    }
  }

  /** 可画层要求包进自动缩放的价格范围。 */
  function primitiveExtent(pane: string, from: number, to: number, range: { low: number; high: number }) {
    for (const primitive of primitives) {
      if ((primitive.pane ?? 'main') !== pane) continue
      const extent = primitive.autoscale?.(from, to)
      if (!extent) continue
      range.low = Math.min(range.low, extent.low)
      range.high = Math.max(range.high, extent.high)
    }
  }

  /** 一帧：先推进各个动画，再画。还有东西在动就预约下一帧。 */
  function render(now = performance.now()) {
    frameRequest = 0
    if (layout.width === 0 || layout.height === 0) return
    const dt = lastFrameAt ? frameDt(now - lastFrameAt) : 1 / 60
    let moving = false
    if (fling.active) {
      const before = time.rightOffset
      time.pan(fling.step(dt))
      if (time.rightOffset === before) fling.stop()
      dirtyMain = true
      moving ||= fling.active
    }
    if (zoomTarget !== null) {
      const current = Math.log(time.barSpacing)
      const target = Math.log(zoomTarget)
      if (Math.abs(target - current) < 1e-3) { time.setSpacing(zoomTarget); zoomTarget = null } else time.setSpacing(Math.exp(approach(current, target, MOTION.zoomEaseRate, dt)))
      dirtyMain = true
      moving ||= zoomTarget !== null
    }
    if (scroll) {
      time.setRightOffset(scroll.value(now))
      if (scroll.done(now)) scroll = null
      dirtyMain = true
      moving ||= scroll !== null
    }
    if (candle) { moving ||= stepCandle(now); dirtyMain = true }
    if (reveal) { if (now - reveal.start >= MOTION.prependRevealMs) reveal = null; else moving = true; dirtyMain = true }
    if (labelColor?.from) { if (now - labelColor.start >= MOTION.labelCrossfadeMs) labelColor.from = null; else moving = true; dirtyMain = true }
    // 手势中价格轴走包络（照 OpenMarket），不跟着每根进出的 K 线抖；触控板横滑停下后再保持一会儿。
    const wheelHold = now - wheelPanAt < WHEEL_PAN_HOLD_MS
    const gesture = (drag?.kind === 'pan' && drag.moved) || fling.active || zoomTarget !== null || scroll !== null || wheelHold
    for (const pane of panes) pane.price.hold(gesture)
    if (wheelHold) { moving = true; dirtyMain = true }
    if (dirtyMain) {
      ensureStudies()
      const how = snapScales ? 'snap' : 'ease'
      snapScales = false
      fitPanes(how)
      const width = measureAxis()
      if (Math.abs(width - layout.axisWidth) > 2) { applyAxisWidth(width); fitPanes(how) }
      for (const pane of panes) if (pane.price.ease(dt)) moving = true
      drawMain(mainCtx, frame(now, true))
      if (ticksMoving(now)) moving = true
      dirtyMain = false
      emitRange()
      emitPanes()
      syncLatestButton()
    }
    const ghostAlpha = ghost ? 1 - (now - ghost.start) / MOTION.crossfadeMs : 0
    if (ghost && ghostAlpha <= 0) ghost = null
    drawOverlay(overlayCtx, frame(now), crosshair, { separator: hoverSeparator, ghost: ghost ? { image: ghost.canvas, alpha: ghostAlpha } : null })
    // 可画层还在动：顶层的只续上层画布，其余的续主层。
    let animatingTop = false
    let animatingMain = false
    for (const primitive of primitives) {
      if (!primitive.animating?.(now)) continue
      if ((primitive.layer ?? 'normal') === 'top') animatingTop = true
      else animatingMain = true
    }
    lastFrameAt = moving || ghost || animatingTop || animatingMain ? now : 0
    if (moving || animatingMain) invalidate(true)
    else if (ghost || animatingTop) invalidate(false)
  }

  function paintLatestButton() {
    const colors = options.colors
    latest.style.background = colors.crosshairLabel
    latest.style.color = colors.crosshairLabelText
    latest.style.border = `1px solid ${colors.axisLine}`
    latest.style.boxShadow = '0 2px 8px rgba(0,0,0,.35)'
  }

  function syncLatestButton() {
    const away = display.length > 0 && time.visibleRange().to < display.length - 1
    latest.style.right = `${layout.axisWidth + LATEST_BUTTON.gap}px`
    latest.style.bottom = `${AXIS_HEIGHT + LATEST_BUTTON.gap}px`
    if (away === latestShown) return
    latestShown = away
    latest.style.opacity = away ? '1' : '0'
    latest.style.transform = away ? 'scale(1)' : 'scale(.85)'
    latest.style.pointerEvents = away ? 'auto' : 'none'
    latest.tabIndex = away ? 0 : -1
  }

  function scrollToLatest() {
    fling.stop()
    scroll = new Tween(time.rightOffset, time.defaultRightOffset, performance.now(), MOTION.scrollTweenMs)
    invalidate()
  }

  function invalidate(mainLayer = true) {
    if (mainLayer) dirtyMain = true
    if (!frameRequest) frameRequest = requestAnimationFrame(render)
  }

  /** 换图型 / 坐标模式时：把旧画面留在上层淡出（交叉淡化）。 */
  function crossfade() {
    if (main.width === 0 || shown.length === 0) return
    const canvas = ghost?.canvas ?? document.createElement('canvas')
    canvas.width = main.width
    canvas.height = main.height
    canvas.getContext('2d')!.drawImage(main, 0, 0)
    ghost = { canvas, start: performance.now() }
  }

  function emitRange() {
    const { from, to } = time.visibleRange()
    const key = `${from}:${to}:${display.length}`
    if (key === lastRange) return
    lastRange = key
    for (const listener of rangeListeners) listener({ from, to, count: display.length })
  }

  const paneInfo = (): PaneInfo[] => panes.map((pane) => ({ id: pane.id, top: pane.box.top, height: pane.box.height }))

  function emitPanes() {
    const info = paneInfo()
    const key = JSON.stringify(info)
    if (key === lastPanes) return
    lastPanes = key
    for (const listener of paneListeners) listener(info)
  }

  function emitCrosshair() {
    const bar = crosshair ? raw[crosshair.index] ?? null : null
    const hovered = crosshair ? panes[paneAt(panes.map((pane) => pane.box), crosshair.y)] ?? null : null
    const event: CrosshairEvent = crosshair && bar
      ? { index: crosshair.index, bar, pane: hovered?.id ?? null, price: hovered ? hovered.price.priceAt(crosshair.y - hovered.box.top) : null, x: time.xOf(crosshair.index), y: crosshair.y }
      : { index: null, bar: null, pane: null, price: null, x: null, y: null }
    for (const listener of crosshairListeners) listener(event)
  }

  const boxes = () => panes.map((pane) => pane.box)

  const region = (x: number, y: number): Region => {
    const right = x >= layout.paneWidth
    if (y >= layout.paneHeight) return right ? 'corner' : 'time'
    if (panes.length > 1 && separatorAt(boxes(), y) >= 0) return 'separator'
    return right ? 'price' : 'pane'
  }

  /** y 所在的窗格；落在分隔线上算上面那格。 */
  const paneIndex = (y: number) => {
    const index = paneAt(boxes(), y)
    return index >= 0 ? index : Math.max(0, panes.findIndex((pane) => y < pane.box.top) - 1)
  }

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = overlay.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function moveCrosshair(x: number, y: number) {
    if (display.length === 0 || x >= layout.paneWidth || y >= layout.paneHeight || x < 0 || y < 0) { setCrosshair(null); return }
    const index = Math.min(display.length - 1, Math.max(0, Math.round(time.indexAt(x))))
    setCrosshair({ index, y })
  }

  /** 图表区域里某点的单击 / 双击事件；坐标轴、分隔线上返回 null。 */
  function mouseEvent(x: number, y: number): ChartMouseEvent | null {
    if (region(x, y) !== 'pane') return null
    const logical = time.indexAt(x)
    const index = Math.round(logical)
    const bar = display.length > 0 && index >= 0 && index < display.length ? raw[index] ?? null : null
    const pane = panes[paneIndex(y)] ?? null
    return { x, y, logical, index: bar ? index : null, time: bar?.time ?? null, bar, pane: pane?.id ?? null, price: pane ? pane.price.priceAt(y - pane.box.top) : null, hovered: hitAt(x, y)?.id ?? null }
  }

  const LAYERS = ['top', 'normal', 'bottom'] as const

  /** 鼠标下面的可画层：从最上层、最后挂上的往下找，第一个命中的算。 */
  function hitAt(x: number, y: number): PrimitiveHit | null {
    const pane = panes[paneIndex(y)]
    if (!pane) return null
    for (const layer of LAYERS) {
      for (let k = primitives.length - 1; k >= 0; k--) {
        const primitive = primitives[k]
        if (!primitive.hitTest || (primitive.layer ?? 'normal') !== layer || (primitive.pane ?? 'main') !== pane.id) continue
        const hit = primitive.hitTest(x, y - pane.box.top)
        if (hit) return hit
      }
    }
    return null
  }

  const paneById = (id = 'main') => panes.find((pane) => pane.id === id) ?? null

  function setCrosshair(next: Crosshair | null) {
    if (next === null && crosshair === null) return
    crosshair = next
    emitCrosshair()
    invalidate(false)
  }

  function setHoverSeparator(index: number) {
    if (index === hoverSeparator) return
    hoverSeparator = index
    invalidate(false)
  }

  const CURSORS: Record<Region, string> = { pane: 'crosshair', price: 'ns-resize', time: 'ew-resize', corner: 'default', separator: 'row-resize' }

  overlay.addEventListener('pointermove', (event) => {
    const point = local(event)
    if (press && Math.hypot(point.x - press.x, point.y - press.y) > 3) press.moved = true
    if (!drag) {
      const where = region(point.x, point.y)
      hovered = where === 'pane' ? hitAt(point.x, point.y) : null
      overlay.style.cursor = hovered?.cursor ?? CURSORS[where]
      setHoverSeparator(where === 'separator' ? separatorAt(boxes(), point.y) : -1)
      moveCrosshair(point.x, point.y)
      return
    }
    if (drag.kind === 'separator') {
      for (const [index, stretch] of resizePanes(drag.stretches, drag.heights, drag.index, point.y - drag.y).entries()) panes[index].stretch = stretch
      placePanes()
      invalidate()
      return
    }
    const dx = point.x - drag.x
    const dy = point.y - drag.y
    drag.x = point.x
    drag.y = point.y
    if (drag.kind === 'pan') {
      if (dx !== 0) drag.moved = true
      time.pan(dx)
      tracker.add(point.x, event.timeStamp)
      const scale = panes[drag.pane].price
      drag.dy += dy
      if (!drag.vertical && Math.abs(drag.dy) > VERTICAL_DEAD_ZONE) { drag.vertical = true; scale.shift(drag.dy) } else if (drag.vertical) scale.shift(dy)
      moveCrosshair(point.x, point.y)
    } else if (drag.kind === 'price') panes[drag.pane].price.stretch(Math.exp(dy * 0.004))
    else { zoomTarget = null; time.setSpacing(time.barSpacing * Math.exp(dx * 0.004)) }
    invalidate()
  })

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const point = local(event)
    press = { x: point.x, y: point.y, moved: false }
    const where = region(point.x, point.y)
    if (where === 'corner') return
    stopMotion()
    tracker.reset()
    tracker.add(point.x, event.timeStamp)
    overlay.setPointerCapture(event.pointerId)
    if (where === 'separator') {
      drag = { kind: 'separator', index: separatorAt(boxes(), point.y), y: point.y, stretches: panes.map((pane) => pane.stretch), heights: panes.map((pane) => pane.box.height) }
      return
    }
    if (where === 'time') { drag = { kind: 'time', x: point.x, y: point.y }; return }
    const pane = paneIndex(point.y)
    drag = where === 'price' ? { kind: 'price', pane, x: point.x, y: point.y } : { kind: 'pan', pane, x: point.x, y: point.y, dy: 0, vertical: false, moved: false }
    if (where === 'pane') overlay.style.cursor = 'grabbing'
  })

  const endDrag = (event: PointerEvent) => {
    if (!drag) return
    if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
    // 松手时还在甩：照 OpenMarket 带惯性滑一段。
    if (drag.kind === 'pan' && event.type === 'pointerup') fling.start(tracker.velocity(event.timeStamp))
    drag = null
    invalidate()
    const point = local(event)
    overlay.style.cursor = CURSORS[region(point.x, point.y)]
  }
  overlay.addEventListener('pointerup', endDrag)
  overlay.addEventListener('pointercancel', endDrag)
  overlay.addEventListener('pointerleave', () => { if (!drag) { setCrosshair(null); setHoverSeparator(-1) } })

  overlay.addEventListener('click', (event) => {
    if (press?.moved) return
    const point = local(event)
    const info = mouseEvent(point.x, point.y)
    if (info) for (const listener of clickListeners) listener(info)
  })

  overlay.addEventListener('dblclick', (event) => {
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'pane') {
      const info = mouseEvent(point.x, point.y)
      if (info) for (const listener of dblClickListeners) listener(info)
      return
    }
    if (where === 'price') panes[paneIndex(point.y)].price.setOptions({ autoScale: true })
    else if (where === 'time') animateReset()
    else if (where === 'separator') { for (const pane of panes) pane.stretch = pane.study ? STUDY_STRETCH : MAIN_STRETCH; placePanes() }
    else return
    invalidate()
  })

  overlay.addEventListener('wheel', (event) => {
    event.preventDefault()
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'price') panes[paneIndex(point.y)].price.stretch(Math.exp(wheelPixels(event.deltaY, event.deltaMode, layout.height) * 0.002))
    else {
      const action = wheelAction(event, { ctrlHeld, windows, page: layout.height, now: event.timeStamp, residue })
      if (action.kind === 'pan') { stopMotion(); time.pan(-action.dx); wheelPanAt = performance.now() }
      else if (action.kind === 'zoom') zoomTo((zoomTarget ?? time.barSpacing) * action.factor)
    }
    moveCrosshair(point.x, point.y)
    invalidate()
  }, { passive: false })

  /** 滚轮 / 快捷键缩放：只定目标间距，逐帧以最新 K 线为锚追过去。 */
  function zoomTo(spacing: number) {
    fling.stop()
    zoomTarget = time.clampSpacing(spacing)
    invalidate()
  }

  /** 复位视图：间距和右侧留白都补间回默认（双击时间轴、重置图表视图）。 */
  function animateReset() {
    zoomTo(time.defaultSpacing)
    scroll = new Tween(time.rightOffset, time.defaultRightOffset, performance.now(), MOTION.scrollTweenMs)
  }

  const observer = new ResizeObserver((entries) => {
    const box = entries[entries.length - 1]?.devicePixelContentBoxSize?.[0]
    relayout(box ? { width: box.inlineSize, height: box.blockSize } : undefined)
    invalidate()
  })
  try { observer.observe(root, { box: 'device-pixel-content-box' }) } catch { observer.observe(root) }
  // 网页字体（Inter）载入后重画一次：之前画上去的是后备字体，坐标轴宽度也要按新字体重算。
  const onFonts = () => invalidate()
  document.fonts?.addEventListener?.('loadingdone', onFonts)
  // 记住 Ctrl 是不是真按着：触控板捏合也报 ctrlKey，靠这个区分（照 OpenMarket）。
  const onKey = (event: KeyboardEvent) => { ctrlHeld = event.ctrlKey }
  const onBlur = () => { ctrlHeld = false }
  window.addEventListener('keydown', onKey)
  window.addEventListener('keyup', onKey)
  window.addEventListener('blur', onBlur)
  latest.addEventListener('click', scrollToLatest)
  latest.addEventListener('pointerenter', () => { setCrosshair(null); latest.style.filter = 'brightness(1.25)' })
  latest.addEventListener('pointerleave', () => { latest.style.filter = '' })
  paintLatestButton()
  const ticker = window.setInterval(() => {
    if (options.lastPrice.countdown && options.intervalMs !== null && display.length > 0) invalidate()
  }, 1000)
  relayout()

  /** 挂可画层：挂上就重画；返回的函数摘掉它（摘过再调不做事）。 */
  function attach(primitive: ChartPrimitive) {
    primitives = [...primitives, primitive]
    primitive.attached?.({ requestUpdate: () => invalidate() })
    invalidate()
    return () => {
      if (!primitives.includes(primitive)) return
      primitives = primitives.filter((item) => item !== primitive)
      primitive.detached?.()
      invalidate()
    }
  }

  return {
    element: root,
    setData(bars) {
      stopMotion()
      zoomTarget = null
      candle = null
      reveal = null
      labelColor = null
      snapScales = true
      snapTicks = true
      for (const pane of panes) pane.price.resetFit()
      raw = normalizeBars(bars)
      rebuildDisplay()
      dataChanged()
      time.setCount(raw.length, { prepended: 0 })
      time.reset()
      crosshair = null
      emitCrosshair()
      invalidate()
    },
    prependData(bars) {
      const result = prependBars(raw, bars)
      if (result.added === 0) return 0
      raw = result.bars
      rebuildDisplay()
      dataChanged()
      time.setCount(raw.length, { prepended: result.added })
      if (crosshair) crosshair = { ...crosshair, index: crosshair.index + result.added }
      reveal = { before: result.added, start: performance.now() }
      invalidate()
      return result.added
    },
    update(bar) {
      const result = applyBarUpdate(raw, bar)
      if (result.kind === 'ignored') return
      const now = performance.now()
      const previousShown = shown[shown.length - 1]
      raw = result.bars
      rebuildDisplay()
      dataChanged()
      if (result.kind === 'append') time.setCount(raw.length)
      tweenLastBar(result.kind === 'update' ? previousShown : undefined, now)
      // 现价标签涨跌换色：旧底色 200ms 淡出（照 OpenMarket 的价格标签交叉淡化）。
      const color = lastPriceColor(options, display[display.length - 1])
      if (labelColor && labelColor.color !== color) labelColor = { color, from: labelColor.color, start: now }
      else if (!labelColor) labelColor = { color, from: null, start: now }
      if (crosshair === null) emitCrosshair()
      invalidate()
    },
    bars: () => raw,
    applyOptions(patch) {
      const previous = options
      options = mergeOptions(options, patch)
      if (patch.timeScale) time.setOptions(patch.timeScale)
      if (patch.priceScale) price.setOptions(patch.priceScale)
      const restyled = options.seriesType !== previous.seriesType || options.priceScale.mode !== previous.priceScale.mode || options.priceScale.inverted !== previous.priceScale.inverted
      if (restyled) { crossfade(); snapTicks = true }
      if (patch.colors) paintLatestButton()
      if (options.seriesType !== previous.seriesType || options.precision !== previous.precision) rebuildDisplay()
      invalidate()
    },
    options: () => options,
    subscribeCrosshair(listener) { crosshairListeners.add(listener); return () => crosshairListeners.delete(listener) },
    subscribeVisibleRange(listener) { rangeListeners.add(listener); return () => rangeListeners.delete(listener) },
    scrollBars(bars) { stopMotion(); time.scrollBars(bars); invalidate() },
    zoom(factor) { zoomTo((zoomTarget ?? time.barSpacing) * factor) },
    scrollToRealtime: scrollToLatest,
    resetView() { animateReset(); for (const pane of panes) pane.price.setOptions({ autoScale: true }); invalidate() },
    fitContent() { stopMotion(); zoomTarget = null; time.fitContent(); invalidate() },
    setAutoScale(on) { price.setOptions({ autoScale: on }); invalidate() },
    setStudies(specs) {
      const previous = new Map(studies.map((state) => [state.spec.id, state]))
      studies = specs.flatMap((spec): StudyState[] => {
        const def = studyDef(spec.type)
        if (!def) return []
        const key = JSON.stringify([spec.type, spec.inputs ?? {}])
        const kept = previous.get(spec.id)
        return [{ spec: { ...spec }, def, key, output: kept && kept.key === key ? kept.output : null }]
      })
      rebuildPanes()
      invalidate()
    },
    panes: paneInfo,
    subscribePanes(listener) { paneListeners.add(listener); return () => paneListeners.delete(listener) },
    studyReadout(index) {
      ensureStudies()
      const at = index ?? raw.length - 1
      return studies.map((state) => {
        const output = state.output!
        const digits = studyPrecision(state)
        // 叠加在主图的跟价格一样显示全数；副图的大数缩写。
        const format = state.def.overlay ? (value: number) => value.toFixed(digits) : (value: number) => formatValue(value, digits)
        return {
          id: state.spec.id,
          pane: state.def.overlay ? 'main' : state.spec.id,
          missing: state.def.needs === 'buyVolume' && raw.length > 0 && output.plots.length === 0 ? 'buyVolume' : null,
          values: output.plots.map((plot) => {
            const k = at - (plot.offset ?? 0)
            const value = plot.values[k] ?? null
            return { key: plot.key, title: plot.title, color: plot.colors?.[k] ?? plot.color, text: value === null ? '—' : format(value) }
          }),
        }
      })
    },
    screenshot() {
      render()
      const canvas = document.createElement('canvas')
      canvas.width = main.width
      canvas.height = main.height
      const ctx = canvas.getContext('2d')!
      ctx.drawImage(main, 0, 0)
      ctx.drawImage(overlay, 0, 0)
      return canvas
    },
    priceToCoordinate(value, id) {
      const pane = paneById(id)
      return pane && Number.isFinite(value) ? pane.price.yOf(value) : null
    },
    coordinateToPrice(y, id) {
      const pane = paneById(id)
      return pane ? pane.price.priceAt(y) : null
    },
    logicalToCoordinate: (logical) => time.xOf(logical),
    coordinateToLogical: (x) => time.indexAt(x),
    timeToCoordinate(target) {
      const index = indexOfTime(display, target)
      return index < 0 ? null : time.xOf(index)
    },
    coordinateToTime(x) {
      const index = Math.round(time.indexAt(x))
      return display[index]?.time ?? null
    },
    visibleLogicalRange: () => display.length > 0 ? time.logicalRange() : null,
    setVisibleLogicalRange(range) {
      stopMotion()
      zoomTarget = null
      time.setLogicalRange(range.from, range.to)
      invalidate()
    },
    visibleTimeRange() {
      const { from, to } = time.visibleRange()
      return to >= from ? { from: display[from].time, to: display[to].time } : null
    },
    setVisibleTimeRange(range) {
      const first = display.findIndex((bar) => bar.time >= range.from)
      let last = -1
      for (let index = display.length - 1; index >= 0; index--) if (display[index].time <= range.to) { last = index; break }
      if (first < 0 || last < first) return
      stopMotion()
      zoomTarget = null
      time.setLogicalRange(first - 0.5, last + 0.5)
      invalidate()
    },
    subscribeClick(listener) { clickListeners.add(listener); return () => clickListeners.delete(listener) },
    subscribeDblClick(listener) { dblClickListeners.add(listener); return () => dblClickListeners.delete(listener) },
    createPriceLine(input) {
      const line = priceLine(input)
      return { applyOptions: line.applyOptions, options: line.options, remove: attach(line.primitive) }
    },
    attachPrimitive: attach,
    remove() {
      observer.disconnect()
      document.fonts?.removeEventListener?.('loadingdone', onFonts)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('keyup', onKey)
      window.removeEventListener('blur', onBlur)
      window.clearInterval(ticker)
      if (frameRequest) cancelAnimationFrame(frameRequest)
      root.remove()
    },
  }
}
