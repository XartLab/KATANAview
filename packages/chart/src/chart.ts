import { applyBarUpdate, heikinAshi, inferPrecision, normalizeBars, prependBars } from './bars'
import { layoutPanes, MAIN_STRETCH, paneAt, resizePanes, separatorAt, STUDY_STRETCH, type PaneBox } from './panes'
import { PriceScale, type PriceScaleOptions } from './price-scale'
import { drawMain, drawOverlay, formatValue, scaleFont, type Crosshair, type Frame, type Layout, type PaneView } from './render'
import { computeStudy, studyDef } from './studies/registry'
import { emptyOutput, type StudyDef, type StudyInputs, type StudyOutput } from './studies/types'
import { TimeScale } from './time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type CrosshairEvent, type DeepPartial } from './types'

// createChart：把引擎挂到一个 DOM 容器上。两层 canvas（主层 + 十字线层），按设备像素比清晰绘制；
// 交互照 TradingView：拖图平移（竖直拖动转手动价格轴）、滚轮以光标为中心缩放、拖价格轴拉伸、拖时间轴缩放、
// 双击价格轴回自动、双击时间轴复位。指标：叠加的画在主图，其余每个一格副图（照 lightweight-charts 的窗格：
// 伸缩系数分高度、拖分隔线调高度、每格自己的价格轴）。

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
}

const AXIS_HEIGHT = 28
const MIN_AXIS_WIDTH = 56
const VERTICAL_DEAD_ZONE = 6
const STUDY_SCALE: PriceScaleOptions = { mode: 'normal', inverted: false, autoScale: true, marginTop: 0.1, marginBottom: 0.1 }
const BAR_PLOTS = new Set(['histogram', 'columns'])

type Drag =
  | { kind: 'pan'; pane: number; x: number; y: number; dy: number; vertical: boolean }
  | { kind: 'price'; pane: number; x: number; y: number }
  | { kind: 'time'; x: number; y: number }
  | { kind: 'separator'; index: number; y: number; stretches: number[]; heights: number[] }

type Region = 'pane' | 'price' | 'time' | 'corner' | 'separator'

type StudyState = { spec: StudySpec; def: StudyDef; key: string; output: StudyOutput | null }
type PaneState = { id: string; price: PriceScale; stretch: number; box: PaneBox; study: StudyState | null }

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
  const crosshairListeners = new Set<(event: CrosshairEvent) => void>()
  const rangeListeners = new Set<(event: VisibleRangeEvent) => void>()
  const paneListeners = new Set<(panes: readonly PaneInfo[]) => void>()

  const root = document.createElement('div')
  root.className = 'kv-chart'
  root.style.cssText = 'position:relative;width:100%;height:100%;overflow:hidden;touch-action:none;user-select:none'
  const main = document.createElement('canvas')
  const overlay = document.createElement('canvas')
  for (const canvas of [main, overlay]) { canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;display:block'; root.append(canvas) }
  overlay.style.cursor = 'crosshair'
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

  const frame = (): Frame => ({ bars: display, time, price, options, precision, layout, now: Date.now(), panes: paneViews() })

  function rebuildDisplay() {
    display = options.seriesType === 'heikinAshi' ? heikinAshi(raw) : raw
    precision = options.precision ?? inferPrecision(raw)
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
    mainCtx.font = scaleFont(options.font, layout.dpr)
    const samples = ['00:00:00', price.format(display[display.length - 1].close, precision)]
    for (const pane of panes) {
      const format = paneFormat(pane)
      samples.push(format(pane.price.priceAt(0)), format(pane.price.priceAt(pane.box.height)))
    }
    const widest = Math.max(...samples.map((text) => mainCtx.measureText(text).width)) / layout.dpr
    return Math.max(MIN_AXIS_WIDTH, Math.ceil(widest + 18))
  }

  function relayout() {
    const rect = root.getBoundingClientRect()
    layout.dpr = window.devicePixelRatio || 1
    layout.width = Math.max(0, Math.floor(rect.width))
    layout.height = Math.max(0, Math.floor(rect.height))
    for (const canvas of [main, overlay]) {
      canvas.width = Math.round(layout.width * layout.dpr)
      canvas.height = Math.round(layout.height * layout.dpr)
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

  function fitPanes() {
    const { from, to } = time.visibleRange()
    if (to < from) return
    const future = Math.ceil(time.indexAt(layout.paneWidth) - 0.5)
    const closeOnly = ['line', 'lineMarkers', 'step', 'area', 'baseline', 'columns'].includes(options.seriesType)
    const range = { low: Infinity, high: -Infinity }
    for (let index = from; index <= to; index++) {
      const bar = display[index]
      range.high = Math.max(range.high, closeOnly ? bar.close : bar.high)
      range.low = Math.min(range.low, closeOnly ? bar.close : bar.low)
    }
    for (const state of studies) if (state.def.overlay && state.spec.visible !== false && state.output) studyExtent(state.output, from, future, range)
    price.autoFit(range.low, range.high, display[from].close)
    for (const pane of panes) {
      if (!pane.study?.output) continue
      const own = { low: Infinity, high: -Infinity }
      if (pane.study.spec.visible !== false) {
        studyExtent(pane.study.output, from, future, own)
        for (const level of pane.study.output.levels) { own.low = Math.min(own.low, level.value); own.high = Math.max(own.high, level.value) }
      }
      if (Number.isFinite(own.low) && Number.isFinite(own.high)) pane.price.autoFit(own.low, own.high, own.low)
    }
  }

  function render() {
    frameRequest = 0
    if (layout.width === 0 || layout.height === 0) return
    if (dirtyMain) {
      ensureStudies()
      fitPanes()
      const width = measureAxis()
      if (Math.abs(width - layout.axisWidth) > 2) { applyAxisWidth(width); fitPanes() }
      drawMain(mainCtx, frame())
      dirtyMain = false
      emitRange()
      emitPanes()
    }
    drawOverlay(overlayCtx, frame(), crosshair, hoverSeparator)
  }

  function invalidate(mainLayer = true) {
    if (mainLayer) dirtyMain = true
    if (!frameRequest) frameRequest = requestAnimationFrame(render)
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
    if (!drag) {
      const where = region(point.x, point.y)
      overlay.style.cursor = CURSORS[where]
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
      time.pan(dx)
      const scale = panes[drag.pane].price
      drag.dy += dy
      if (!drag.vertical && Math.abs(drag.dy) > VERTICAL_DEAD_ZONE) { drag.vertical = true; scale.shift(drag.dy) } else if (drag.vertical) scale.shift(dy)
      moveCrosshair(point.x, point.y)
    } else if (drag.kind === 'price') panes[drag.pane].price.stretch(Math.exp(dy * 0.004))
    else time.zoom(Math.exp(dx * 0.004), layout.paneWidth)
    invalidate()
  })

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'corner') return
    overlay.setPointerCapture(event.pointerId)
    if (where === 'separator') {
      drag = { kind: 'separator', index: separatorAt(boxes(), point.y), y: point.y, stretches: panes.map((pane) => pane.stretch), heights: panes.map((pane) => pane.box.height) }
      return
    }
    if (where === 'time') { drag = { kind: 'time', x: point.x, y: point.y }; return }
    const pane = paneIndex(point.y)
    drag = where === 'price' ? { kind: 'price', pane, x: point.x, y: point.y } : { kind: 'pan', pane, x: point.x, y: point.y, dy: 0, vertical: false }
    if (where === 'pane') overlay.style.cursor = 'grabbing'
  })

  const endDrag = (event: PointerEvent) => {
    if (!drag) return
    if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
    drag = null
    const point = local(event)
    overlay.style.cursor = CURSORS[region(point.x, point.y)]
  }
  overlay.addEventListener('pointerup', endDrag)
  overlay.addEventListener('pointercancel', endDrag)
  overlay.addEventListener('pointerleave', () => { if (!drag) { setCrosshair(null); setHoverSeparator(-1) } })

  overlay.addEventListener('dblclick', (event) => {
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'price') panes[paneIndex(point.y)].price.setOptions({ autoScale: true })
    else if (where === 'time') time.reset()
    else if (where === 'separator') { for (const pane of panes) pane.stretch = pane.study ? STUDY_STRETCH : MAIN_STRETCH; placePanes() }
    else return
    invalidate()
  })

  overlay.addEventListener('wheel', (event) => {
    event.preventDefault()
    const point = local(event)
    const where = region(point.x, point.y)
    const unit = event.deltaMode === 1 ? 16 : 1
    const dx = event.deltaX * unit
    const dy = event.deltaY * unit
    if (where === 'price') panes[paneIndex(point.y)].price.stretch(Math.exp(dy * 0.002))
    else if (Math.abs(dx) > Math.abs(dy)) time.pan(-dx)
    else time.zoom(Math.exp(-dy * 0.0015), Math.min(point.x, layout.paneWidth))
    moveCrosshair(point.x, point.y)
    invalidate()
  }, { passive: false })

  const observer = new ResizeObserver(() => { relayout(); invalidate() })
  observer.observe(root)
  const ticker = window.setInterval(() => {
    if (options.lastPrice.countdown && options.intervalMs !== null && display.length > 0) invalidate()
  }, 1000)
  relayout()

  return {
    element: root,
    setData(bars) {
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
      invalidate()
      return result.added
    },
    update(bar) {
      const result = applyBarUpdate(raw, bar)
      if (result.kind === 'ignored') return
      raw = result.bars
      rebuildDisplay()
      dataChanged()
      if (result.kind === 'append') time.setCount(raw.length)
      if (crosshair === null) emitCrosshair()
      invalidate()
    },
    bars: () => raw,
    applyOptions(patch) {
      const previous = options
      options = mergeOptions(options, patch)
      if (patch.timeScale) time.setOptions(patch.timeScale)
      if (patch.priceScale) price.setOptions(patch.priceScale)
      if (options.seriesType !== previous.seriesType || options.precision !== previous.precision) rebuildDisplay()
      invalidate()
    },
    options: () => options,
    subscribeCrosshair(listener) { crosshairListeners.add(listener); return () => crosshairListeners.delete(listener) },
    subscribeVisibleRange(listener) { rangeListeners.add(listener); return () => rangeListeners.delete(listener) },
    scrollBars(bars) { time.scrollBars(bars); invalidate() },
    zoom(factor) { time.zoom(factor, layout.paneWidth); invalidate() },
    scrollToRealtime() { time.scrollToRealtime(); invalidate() },
    resetView() { time.reset(); for (const pane of panes) pane.price.setOptions({ autoScale: true }); invalidate() },
    fitContent() { time.fitContent(); invalidate() },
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
    remove() {
      observer.disconnect()
      window.clearInterval(ticker)
      if (frameRequest) cancelAnimationFrame(frameRequest)
      root.remove()
    },
  }
}
