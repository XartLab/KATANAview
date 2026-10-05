import { applyBarUpdate, heikinAshi, inferPrecision, normalizeBars, prependBars } from './bars'
import { PriceScale } from './price-scale'
import { drawMain, drawOverlay, scaleFont, type Crosshair, type Frame, type Layout } from './render'
import { TimeScale } from './time-scale'
import { DEFAULT_OPTIONS, mergeOptions, type Bar, type ChartOptions, type CrosshairEvent, type DeepPartial } from './types'

// createChart：把引擎挂到一个 DOM 容器上。两层 canvas（主层 + 十字线层），按设备像素比清晰绘制；
// 交互照 TradingView：拖图平移（竖直拖动转手动价格轴）、滚轮以光标为中心缩放、拖价格轴拉伸、拖时间轴缩放、
// 双击价格轴回自动、双击时间轴复位。

export type VisibleRangeEvent = { from: number; to: number; count: number }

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
  screenshot(): HTMLCanvasElement
  remove(): void
}

const AXIS_HEIGHT = 28
const MIN_AXIS_WIDTH = 56
const VERTICAL_DEAD_ZONE = 6

type Drag = { kind: 'pan' | 'price' | 'time'; x: number; y: number; dy: number; vertical: boolean }

export function createChart(container: HTMLElement, initial: DeepPartial<ChartOptions> = {}): ChartApi {
  let options = mergeOptions(DEFAULT_OPTIONS, initial)
  let raw: Bar[] = []
  let display: Bar[] = []
  let precision = 2
  const time = new TimeScale(options.timeScale)
  const price = new PriceScale(options.priceScale)
  const layout: Layout = { width: 0, height: 0, paneWidth: 0, paneHeight: 0, axisWidth: MIN_AXIS_WIDTH, axisHeight: AXIS_HEIGHT, dpr: 1 }
  let crosshair: Crosshair | null = null
  let drag: Drag | null = null
  let frameRequest = 0
  let dirtyMain = true
  let lastRange = ''
  const crosshairListeners = new Set<(event: CrosshairEvent) => void>()
  const rangeListeners = new Set<(event: VisibleRangeEvent) => void>()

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

  const frame = (): Frame => ({ bars: display, time, price, options, precision, layout, now: Date.now() })

  function rebuildDisplay() {
    display = options.seriesType === 'heikinAshi' ? heikinAshi(raw) : raw
    precision = options.precision ?? inferPrecision(raw)
  }

  function measureAxis() {
    if (display.length === 0) return MIN_AXIS_WIDTH
    mainCtx.font = scaleFont(options.font, layout.dpr)
    const { from, to } = time.visibleRange()
    let high = -Infinity
    let low = Infinity
    for (let index = from; index <= to; index++) { high = Math.max(high, display[index].high); low = Math.min(low, display[index].low) }
    const samples = [price.format(high, precision), price.format(low, precision), price.format(display[display.length - 1].close, precision), '00:00:00']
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
    applyAxisWidth(measureAxis())
  }

  function applyAxisWidth(width: number) {
    layout.axisWidth = width
    layout.paneWidth = Math.max(0, layout.width - width)
    layout.paneHeight = Math.max(0, layout.height - AXIS_HEIGHT)
    time.setWidth(layout.paneWidth)
    price.setHeight(layout.paneHeight)
  }

  function fitPrice() {
    const { from, to } = time.visibleRange()
    if (to < from) return
    const closeOnly = ['line', 'lineMarkers', 'step', 'area', 'baseline', 'columns'].includes(options.seriesType)
    let high = -Infinity
    let low = Infinity
    for (let index = from; index <= to; index++) {
      const bar = display[index]
      high = Math.max(high, closeOnly ? bar.close : bar.high)
      low = Math.min(low, closeOnly ? bar.close : bar.low)
    }
    price.autoFit(low, high, display[from].close)
  }

  function render() {
    frameRequest = 0
    if (layout.width === 0 || layout.height === 0) return
    if (dirtyMain) {
      const width = measureAxis()
      if (Math.abs(width - layout.axisWidth) > 2) applyAxisWidth(width)
      fitPrice()
      drawMain(mainCtx, frame())
      dirtyMain = false
      emitRange()
    }
    drawOverlay(overlayCtx, frame(), crosshair)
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

  function emitCrosshair() {
    const bar = crosshair ? raw[crosshair.index] ?? null : null
    const event: CrosshairEvent = crosshair && bar
      ? { index: crosshair.index, bar, price: price.priceAt(crosshair.y), x: time.xOf(crosshair.index), y: crosshair.y }
      : { index: null, bar: null, price: null, x: null, y: null }
    for (const listener of crosshairListeners) listener(event)
  }

  const region = (x: number, y: number): 'pane' | 'price' | 'time' | 'corner' => {
    const right = x >= layout.paneWidth
    const bottom = y >= layout.paneHeight
    return right && bottom ? 'corner' : right ? 'price' : bottom ? 'time' : 'pane'
  }

  const local = (event: { clientX: number; clientY: number }) => {
    const rect = overlay.getBoundingClientRect()
    return { x: event.clientX - rect.left, y: event.clientY - rect.top }
  }

  function moveCrosshair(x: number, y: number) {
    if (display.length === 0 || region(x, y) !== 'pane') { setCrosshair(null); return }
    const index = Math.min(display.length - 1, Math.max(0, Math.round(time.indexAt(x))))
    setCrosshair({ index, y })
  }

  function setCrosshair(next: Crosshair | null) {
    if (next === null && crosshair === null) return
    crosshair = next
    emitCrosshair()
    invalidate(false)
  }

  overlay.addEventListener('pointermove', (event) => {
    const point = local(event)
    if (!drag) {
      const where = region(point.x, point.y)
      overlay.style.cursor = where === 'price' ? 'ns-resize' : where === 'time' ? 'ew-resize' : where === 'corner' ? 'default' : 'crosshair'
      moveCrosshair(point.x, point.y)
      return
    }
    const dx = point.x - drag.x
    const dy = point.y - drag.y
    drag.x = point.x
    drag.y = point.y
    if (drag.kind === 'pan') {
      time.pan(dx)
      drag.dy += dy
      if (!drag.vertical && Math.abs(drag.dy) > VERTICAL_DEAD_ZONE) { drag.vertical = true; price.shift(drag.dy) } else if (drag.vertical) price.shift(dy)
      moveCrosshair(point.x, point.y)
    } else if (drag.kind === 'price') price.stretch(Math.exp(dy * 0.004))
    else time.zoom(Math.exp(dx * 0.004), layout.paneWidth)
    invalidate()
  })

  overlay.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'corner') return
    overlay.setPointerCapture(event.pointerId)
    drag = { kind: where === 'pane' ? 'pan' : where, x: point.x, y: point.y, dy: 0, vertical: false }
    if (where === 'pane') overlay.style.cursor = 'grabbing'
  })

  const endDrag = (event: PointerEvent) => {
    if (!drag) return
    if (overlay.hasPointerCapture(event.pointerId)) overlay.releasePointerCapture(event.pointerId)
    drag = null
    const point = local(event)
    overlay.style.cursor = region(point.x, point.y) === 'pane' ? 'crosshair' : overlay.style.cursor
  }
  overlay.addEventListener('pointerup', endDrag)
  overlay.addEventListener('pointercancel', endDrag)
  overlay.addEventListener('pointerleave', () => { if (!drag) setCrosshair(null) })

  overlay.addEventListener('dblclick', (event) => {
    const point = local(event)
    const where = region(point.x, point.y)
    if (where === 'price') { price.setOptions({ autoScale: true }); invalidate() }
    if (where === 'time') { time.reset(); invalidate() }
  })

  overlay.addEventListener('wheel', (event) => {
    event.preventDefault()
    const point = local(event)
    const where = region(point.x, point.y)
    const unit = event.deltaMode === 1 ? 16 : 1
    const dx = event.deltaX * unit
    const dy = event.deltaY * unit
    if (where === 'price') price.stretch(Math.exp(dy * 0.002))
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
    resetView() { time.reset(); price.setOptions({ autoScale: true }); invalidate() },
    fitContent() { time.fitContent(); invalidate() },
    setAutoScale(on) { price.setOptions({ autoScale: on }); invalidate() },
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
