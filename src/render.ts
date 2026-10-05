import { CANDLE, candleRadius, candleShape, candleWidth, insetBody, wickWidth, type Box, type CandleShape } from './candle'
import { swingPoints, visibleExtremes, type Extreme } from './maxima'
import { easeOutCubic, MOTION } from './motion'
import { PANE_SEPARATOR, paneAt } from './panes'
import type { PriceScale } from './price-scale'
import type { Plot, StudyOutput } from './studies/types'
import type { TimeScale } from './time-scale'
import { formatCrosshairTime, pickTimeTicks } from './time-ticks'
import type { AxisLabelMode, Bar, ChartOptions } from './types'

// 绘制：主层（背景、网格、各窗格内容、分隔线、坐标轴）与十字线层分开，十字线移动只重画上层。
// 全部在设备像素里画（坐标 × dpr 再取整），线条与实体边缘清晰。窗格内容在平移到窗格顶部的坐标系里画，
// 所以 K 线和指标的画法不用关心自己在第几格。

/** paneHeight 是全部窗格加分隔线的总高（时间轴在它下面）。 */
export type Layout = { width: number; height: number; paneWidth: number; paneHeight: number; axisWidth: number; axisHeight: number; dpr: number }

/** 一个窗格：主图（K 线 + 叠加指标）或一个副图指标。format 是这格价格轴的数字格式。 */
export type PaneView = {
  id: string
  top: number
  height: number
  price: PriceScale
  format: (value: number) => string
  main: boolean
  studies: readonly { id: string; output: StudyOutput; visible: boolean }[]
}

export type Frame = {
  bars: readonly Bar[]
  time: TimeScale
  /** 主图价格轴。 */
  price: PriceScale
  options: ChartOptions
  precision: number
  layout: Layout
  now: number
  /** 省略时只有主图一格。 */
  panes?: readonly PaneView[]
  /** 带透明度的刻度（淡入淡出）；省略时按当前范围现算、全不透明。price 按窗格分组。 */
  ticks?: { price: readonly (readonly FadedPriceTick[])[]; time: readonly FadedTimeTick[] }
  /** 刚补进来的历史（序号 < before）还在淡入：盖一层 alpha 的背景色。 */
  reveal?: { before: number; alpha: number }
  /** 现价标签涨跌换色时，旧底色还在淡出（照 OpenMarket 200ms 交叉淡化）。 */
  labelFade?: { from: string; progress: number }
  /** 真实的最新一根。实时 K 线补间时 bars 的最后一根是插值，现价标签的文字与涨跌色仍用真实值。 */
  last?: Bar
}

export type FadedPriceTick = { price: number; alpha: number }
export type FadedTimeTick = { index: number; label: string; alpha: number }

/** 这一帧应该有的刻度（不带淡入淡出）：价格按窗格分组，时间带 K 线时间做键。 */
export function tickCandidates(frame: Frame): { price: number[][]; time: { index: number; time: number; label: string }[] } {
  if (frame.bars.length === 0) return { price: panesOf(frame).map(() => []), time: [] }
  const extent = visibleExtent(frame)
  const time = pickTimeTicks(
    frame.bars.slice(extent.from, extent.to + 1).map((bar, offset) => ({ index: extent.from + offset, time: bar.time, x: frame.time.xOf(extent.from + offset) })),
    frame.options.timeZone, TIME_LABEL_DISTANCE, frame.bars[extent.from - 1]?.time ?? null,
  ).map((tick) => ({ index: tick.index, time: frame.bars[tick.index].time, label: tick.label }))
  return { price: panesOf(frame).map((pane) => pane.price.ticks(PRICE_TICK_SPACING).map((tick) => tick.price)), time }
}

/** y 是整张图里的坐标（跨窗格）。 */
export type Crosshair = { index: number; y: number }

type Ctx = CanvasRenderingContext2D
type Body = CandleShape['body']

const TIME_LABEL_DISTANCE = 90
const PRICE_TICK_SPACING = 36

export function withAlpha(color: string, alpha: number): string {
  const hex = color.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i)
  if (hex) {
    const value = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1]
    const n = parseInt(value, 16)
    return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`
  }
  const rgb = color.match(/^rgba?\(([^)]+)\)$/i)
  if (rgb) {
    const [r, g, b] = rgb[1].split(',').map((part) => part.trim())
    return `rgba(${r},${g},${b},${alpha})`
  }
  return color
}

export function scaleFont(font: string, dpr: number): string {
  return font.replace(/(\d+(?:\.\d+)?)px/, (_, size) => `${Number(size) * dpr}px`)
}

const px = (value: number, dpr: number) => Math.round(value * dpr)

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const hours = Math.floor(total / 3600)
  const minutes = Math.floor((total % 3600) / 60)
  const seconds = total % 60
  const two = (value: number) => String(value).padStart(2, '0')
  return hours > 0 ? `${hours}:${two(minutes)}:${two(seconds)}` : `${two(minutes)}:${two(seconds)}`
}

/** 副图数值：大数用 K / M / B，其余按精度。 */
export function formatValue(value: number, precision: number): string {
  const abs = Math.abs(value)
  if (abs >= 1e4) {
    for (const [unit, suffix] of [[1e9, 'B'], [1e6, 'M'], [1e3, 'K']] as const) {
      if (abs >= unit) return `${Number((value / unit).toFixed(2))}${suffix}`
    }
  }
  return value.toFixed(precision)
}

/** 标签底色上的文字：亮底用深字，暗底用白字。 */
export function readableOn(color: string): string {
  const rgb = withAlpha(color, 1).match(/^rgba\((\d+),(\d+),(\d+)/)
  if (!rgb) return '#ffffff'
  const [r, g, b] = rgb.slice(1).map(Number)
  return 0.299 * r + 0.587 * g + 0.114 * b > 150 ? '#141311' : '#ffffff'
}

/** 没给窗格时，整个绘图区是主图一格。 */
export function panesOf(frame: Frame): readonly PaneView[] {
  return frame.panes ?? [{ id: 'main', top: 0, height: frame.layout.paneHeight, price: frame.price, format: (value) => frame.price.format(value, frame.precision), main: true, studies: [] }]
}

/** 换成某一格的视角：价格轴是这格的，paneHeight 是这格的高。 */
function scoped(frame: Frame, pane: PaneView): Frame {
  return { ...frame, price: pane.price, layout: { ...frame.layout, paneHeight: pane.height } }
}

function visibleExtent(frame: Frame) {
  const { from, to } = frame.time.visibleRange()
  let volume = 0
  for (let index = from; index <= to; index++) volume = Math.max(volume, frame.bars[index]?.volume ?? 0)
  return { from, to, volume }
}

export function drawMain(ctx: Ctx, frame: Frame) {
  const { layout, options, time } = frame
  const { dpr } = layout
  ctx.fillStyle = options.colors.background
  ctx.fillRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  if (frame.bars.length === 0) return
  const extent = visibleExtent(frame)
  const panes = panesOf(frame)
  const ticks = frame.ticks ?? (() => {
    const raw = tickCandidates(frame)
    return { price: raw.price.map((list) => list.map((price) => ({ price, alpha: 1 }))), time: raw.time.map((tick) => ({ index: tick.index, label: tick.label, alpha: 1 })) }
  })()
  panes.forEach((pane, index) => {
    const view = scoped(frame, pane)
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    drawGrid(ctx, view, ticks.price[index] ?? [], ticks.time)
    ctx.beginPath()
    ctx.rect(0, 0, px(layout.paneWidth, dpr), px(pane.height, dpr))
    ctx.clip()
    if (pane.main) {
      if (options.volume.visible && options.seriesType !== 'volumeBars') drawVolume(ctx, view, extent)
      drawSeries(ctx, view, extent)
    }
    for (const study of pane.studies) if (study.visible) drawStudy(ctx, view, study.output)
    if (pane.main && hasLine(options.highLow)) for (const point of visibleExtremes(view.bars, extent.from, extent.to)) dashedLine(ctx, view, point.price, extremeColor(options, point))
    if (pane.main && options.lastPrice.line && hasLine(options.lastPrice.label)) dashedLine(ctx, view, view.bars[view.bars.length - 1].close, lastColor(view))
    if (pane.main) drawMaxima(ctx, view, extent)
    ctx.restore()
  })
  if (frame.reveal && frame.reveal.alpha > 0) {
    const edge = Math.min(layout.paneWidth, time.xOf(frame.reveal.before - 0.5))
    if (edge > 0) {
      ctx.fillStyle = withAlpha(options.colors.background, frame.reveal.alpha)
      ctx.fillRect(0, 0, px(edge, dpr), px(layout.paneHeight, dpr))
    }
  }

  drawAxes(ctx, frame, panes, ticks.price, ticks.time)
  panes.forEach((pane) => {
    ctx.save()
    ctx.translate(0, px(pane.top, dpr))
    drawValueLabels(ctx, scoped(frame, pane), pane)
    ctx.restore()
  })
}

function drawGrid(ctx: Ctx, frame: Frame, priceTicks: readonly FadedPriceTick[], timeTicks: readonly FadedTimeTick[]) {
  const { layout, options, price, time } = frame
  const { dpr } = layout
  const paneW = px(layout.paneWidth, dpr)
  const paneH = px(layout.paneHeight, dpr)
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.strokeStyle = options.colors.grid
  const line = (alpha: number, draw: () => void) => {
    ctx.globalAlpha = alpha
    ctx.beginPath()
    draw()
    ctx.stroke()
  }
  if (options.grid === 'both' || options.grid === 'horizontal') for (const tick of priceTicks) line(tick.alpha, () => { const y = px(price.yOf(tick.price), dpr) + 0.5; ctx.moveTo(0, y); ctx.lineTo(paneW, y) })
  if (options.grid === 'both' || options.grid === 'vertical') for (const tick of timeTicks) line(tick.alpha, () => { const x = px(time.xOf(tick.index), dpr) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, paneH) })
  ctx.globalAlpha = 1
}

/** 柱宽（设备像素）：K 线、成交量、柱状图共用，照 OpenMarket 的实体宽算法（见 candle.ts）。 */
function barWidth(frame: Frame, ratio: number = CANDLE.ratio) {
  return candleWidth(frame.time.barSpacing, frame.layout.dpr, ratio)
}

/** 宽 width 的柱子以第 index 根的中线（与 K 线影线同一条，见 candle.ts）居中时的左边。 */
const barLeft = (frame: Frame, index: number, width: number) => px(frame.time.xOf(index), frame.layout.dpr) + (wickWidth(frame.layout.dpr) % 2) / 2 - width / 2

function drawVolume(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }) {
  if (extent.volume <= 0) return
  const { dpr, paneHeight } = frame.layout
  const area = paneHeight * frame.options.volume.height
  const width = barWidth(frame)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const height = Math.max(1, Math.round((bar.volume / extent.volume) * area * dpr))
    ctx.fillStyle = bar.close >= bar.open ? frame.options.colors.volumeUp : frame.options.colors.volumeDown
    ctx.fillRect(barLeft(frame, index, width), px(paneHeight, dpr) - height, width, height)
  }
}

function drawSeries(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }) {
  switch (frame.options.seriesType) {
    case 'candles': case 'heikinAshi': return drawCandles(ctx, frame, extent, false)
    case 'hollow': return drawCandles(ctx, frame, extent, true)
    case 'volumeBars': return drawCandles(ctx, frame, extent, false, true)
    case 'bars': return drawOhlcBars(ctx, frame, extent)
    case 'columns': return drawColumns(ctx, frame, extent)
    case 'highLow': return drawHighLow(ctx, frame, extent)
    case 'line': case 'lineMarkers': case 'step': return drawLine(ctx, frame, extent)
    case 'area': return drawArea(ctx, frame, extent)
    case 'hlcArea': return drawHlcArea(ctx, frame, extent)
    case 'baseline': return drawBaseline(ctx, frame, extent)
  }
}

/**
 * 蜡烛（实心、空心、平均 K、按量变宽）照 OpenMarket 画：几何见 candle.ts。
 * 同色的实体、影线各进一条路径一次填完；实体先画，影线后画（影线伸进实体 1 个 CSS 像素盖住接缝）。
 * 空心与描边：外框填边框色，空心用 evenodd 挖掉里面一圈，描边再在里面填实体色。
 */
function drawCandles(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }, hollow: boolean, byVolume = false) {
  const { dpr } = frame.layout
  const colors = frame.options.colors
  const spacing = frame.time.barSpacing
  const full = barWidth(frame)
  const wick = wickWidth(dpr)
  const radius = candleRadius(spacing, dpr)
  const outer = new Map<string, Body[]>()
  const inner = new Map<string, Body[]>()
  const wicks = new Map<string, Box[]>()
  const add = <T>(layer: Map<string, T[]>, color: string, item: T) => { const list = layer.get(color); if (list) list.push(item); else layer.set(color, [item]) }
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const up = bar.close >= bar.open
    const trendUp = hollow ? bar.close >= (frame.bars[index - 1]?.close ?? bar.open) : up
    const width = byVolume && extent.volume > 0 ? candleWidth(spacing * Math.sqrt(bar.volume / extent.volume), dpr) : full
    const y = { open: frame.price.yOf(bar.open) * dpr, high: frame.price.yOf(bar.high) * dpr, low: frame.price.yOf(bar.low) * dpr, close: frame.price.yOf(bar.close) * dpr }
    const empty = hollow && up
    const shape = candleShape(px(frame.time.xOf(index), dpr), y, width, wick, radius, dpr, empty ? wick : undefined)
    for (const box of shape.wicks) add(wicks, trendUp ? colors.upWick : colors.downWick, box)
    const fill = hollow ? (trendUp ? colors.up : colors.down) : (up ? colors.up : colors.down)
    const border = hollow ? (trendUp ? colors.upBorder : colors.downBorder) : (up ? colors.upBorder : colors.downBorder)
    const hole = insetBody(shape.body, wick)
    add(outer, border, shape.body)
    if (hole && empty) add(outer, border, hole)
    else if (hole && border !== fill) add(inner, fill, hole)
  }
  for (const [color, bodies] of outer) fillBodies(ctx, color, bodies, 'evenodd')
  for (const [color, bodies] of inner) fillBodies(ctx, color, bodies, 'nonzero')
  for (const [color, boxes] of wicks) {
    ctx.fillStyle = color
    ctx.beginPath()
    for (const box of boxes) ctx.rect(box.x, box.y, box.width, box.height)
    ctx.fill()
  }
}

/** 一种颜色的实体一次填完：有圆角走 roundRect，没有走 rect。evenodd 让空心实体的内圈挖空（实体之间互不重叠，不影响其他）。 */
function fillBodies(ctx: Ctx, color: string, bodies: Body[], rule: CanvasFillRule) {
  ctx.fillStyle = color
  ctx.beginPath()
  for (const body of bodies) {
    if (body.radius > 0) ctx.roundRect(body.x, body.y, body.width, body.height, body.radius)
    else ctx.rect(body.x, body.y, body.width, body.height)
  }
  ctx.fill(rule)
}

function drawOhlcBars(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const line = wickWidth(dpr)
  const tick = Math.max(1, Math.floor(frame.time.barSpacing * dpr * 0.35))
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const xc = px(frame.time.xOf(index), dpr)
    const yHigh = px(frame.price.yOf(bar.high), dpr)
    const yLow = px(frame.price.yOf(bar.low), dpr)
    ctx.fillStyle = bar.close >= bar.open ? frame.options.colors.up : frame.options.colors.down
    ctx.fillRect(xc - Math.floor(line / 2), Math.min(yHigh, yLow), line, Math.max(1, Math.abs(yLow - yHigh)))
    ctx.fillRect(xc - Math.floor(line / 2) - tick, px(frame.price.yOf(bar.open), dpr) - Math.floor(line / 2), tick, line)
    ctx.fillRect(xc + Math.ceil(line / 2), px(frame.price.yOf(bar.close), dpr) - Math.floor(line / 2), tick, line)
  }
}

function drawColumns(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr, paneHeight } = frame.layout
  const width = barWidth(frame)
  const bottom = px(paneHeight, dpr)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const y = px(frame.price.yOf(bar.close), dpr)
    ctx.fillStyle = bar.close >= (frame.bars[index - 1]?.close ?? bar.open) ? withAlpha(frame.options.colors.up, 0.6) : withAlpha(frame.options.colors.down, 0.6)
    ctx.fillRect(barLeft(frame, index, width), y, width, Math.max(1, bottom - y))
  }
}

function drawHighLow(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const width = barWidth(frame)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const yHigh = px(frame.price.yOf(bar.high), dpr)
    const yLow = px(frame.price.yOf(bar.low), dpr)
    ctx.fillStyle = bar.close >= bar.open ? frame.options.colors.up : frame.options.colors.down
    ctx.fillRect(barLeft(frame, index, width), Math.min(yHigh, yLow), width, Math.max(1, Math.abs(yLow - yHigh)))
  }
}

function closePath(ctx: Ctx, frame: Frame, extent: { from: number; to: number }, value: (bar: Bar) => number, step = false) {
  const { dpr } = frame.layout
  let previousY = 0
  for (let index = extent.from; index <= extent.to; index++) {
    const x = frame.time.xOf(index) * dpr
    const y = frame.price.yOf(value(frame.bars[index])) * dpr
    if (index === extent.from) ctx.moveTo(x, y)
    else if (step) { ctx.lineTo(x, previousY); ctx.lineTo(x, y) } else ctx.lineTo(x, y)
    previousY = y
  }
}

/** 线类画到可见范围两侧各多一根，边缘不断。 */
function padded(frame: Frame, extent: { from: number; to: number }) {
  return { from: Math.max(0, extent.from - 1), to: Math.min(frame.bars.length - 1, extent.to + 1) }
}

function drawLine(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const range = padded(frame, extent)
  ctx.strokeStyle = frame.options.colors.line
  ctx.lineWidth = 2 * dpr
  ctx.lineJoin = 'round'
  ctx.beginPath()
  closePath(ctx, frame, range, (bar) => bar.close, frame.options.seriesType === 'step')
  ctx.stroke()
  if (frame.options.seriesType !== 'lineMarkers') return
  const radius = Math.max(2, Math.min(4, frame.time.barSpacing * 0.25)) * dpr
  ctx.fillStyle = frame.options.colors.line
  for (let index = range.from; index <= range.to; index++) {
    ctx.beginPath()
    ctx.arc(frame.time.xOf(index) * dpr, frame.price.yOf(frame.bars[index].close) * dpr, radius, 0, Math.PI * 2)
    ctx.fill()
  }
}

function drawArea(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr, paneHeight } = frame.layout
  const range = padded(frame, extent)
  const color = frame.options.colors.line
  const gradient = ctx.createLinearGradient(0, 0, 0, paneHeight * dpr)
  gradient.addColorStop(0, withAlpha(color, 0.28))
  gradient.addColorStop(1, withAlpha(color, 0))
  ctx.fillStyle = gradient
  ctx.beginPath()
  closePath(ctx, frame, range, (bar) => bar.close)
  ctx.lineTo(frame.time.xOf(range.to) * dpr, paneHeight * dpr)
  ctx.lineTo(frame.time.xOf(range.from) * dpr, paneHeight * dpr)
  ctx.closePath()
  ctx.fill()
  drawLine(ctx, frame, extent)
}

function drawHlcArea(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const range = padded(frame, extent)
  const colors = frame.options.colors
  const band = (upper: (bar: Bar) => number, lower: (bar: Bar) => number, fill: string) => {
    ctx.fillStyle = fill
    ctx.beginPath()
    closePath(ctx, frame, range, upper)
    for (let index = range.to; index >= range.from; index--) ctx.lineTo(frame.time.xOf(index) * dpr, frame.price.yOf(lower(frame.bars[index])) * dpr)
    ctx.closePath()
    ctx.fill()
  }
  band((bar) => bar.high, (bar) => bar.close, withAlpha(colors.up, 0.18))
  band((bar) => bar.close, (bar) => bar.low, withAlpha(colors.down, 0.18))
  ctx.lineWidth = Math.max(1, dpr)
  for (const [value, color] of [[(bar: Bar) => bar.high, colors.up], [(bar: Bar) => bar.low, colors.down], [(bar: Bar) => bar.close, colors.text]] as const) {
    ctx.strokeStyle = color
    ctx.beginPath()
    closePath(ctx, frame, range, value)
    ctx.stroke()
  }
}

function drawBaseline(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr, paneWidth, paneHeight } = frame.layout
  const range = padded(frame, extent)
  const baseY = (paneHeight / 2) * dpr
  const colors = frame.options.colors
  for (const [above, color] of [[true, colors.up], [false, colors.down]] as const) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, above ? 0 : baseY, paneWidth * dpr, above ? baseY : paneHeight * dpr - baseY)
    ctx.clip()
    ctx.fillStyle = withAlpha(color, 0.18)
    ctx.beginPath()
    closePath(ctx, frame, range, (bar) => bar.close)
    ctx.lineTo(frame.time.xOf(range.to) * dpr, baseY)
    ctx.lineTo(frame.time.xOf(range.from) * dpr, baseY)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 2 * dpr
    ctx.beginPath()
    closePath(ctx, frame, range, (bar) => bar.close)
    ctx.stroke()
    ctx.restore()
  }
  ctx.strokeStyle = frame.options.colors.axisLine
  ctx.setLineDash([4 * dpr, 4 * dpr])
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.beginPath()
  ctx.moveTo(0, Math.round(baseY) + 0.5)
  ctx.lineTo(paneWidth * dpr, Math.round(baseY) + 0.5)
  ctx.stroke()
  ctx.setLineDash([])
}

/**
 * 极值标注照 OpenMarket：圆点（半径 2px）落在最高（最低）价那一点，一根 25px 的引线连到价格框；框半透明、圆角 4px、左右留 6px，
 * 字 12px、700 粗；离图左边不到 100px 时标在点的右边，否则在左边。价格写全（不缩成 K / M），波段模式在后面带上相对上一点的涨跌幅（第一点写 0.0%）。
 * 点和引线对齐到影线那一列与整像素上（引线与影线一样粗），框和字跟着引线走。
 */
const MAXIMA = { font: 12, weight: 700, padding: 6, height: 14, radius: 4, leader: 25, dot: 2, flip: 100, backdrop: 0.3 }

const fontFamily = (font: string) => font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')

function drawMaxima(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const mode = frame.options.maxima
  if (mode === 'off') return
  const points = mode === 'basic' ? visibleExtremes(frame.bars, extent.from, extent.to) : swingPoints(frame.bars, extent.from, extent.to)
  const { dpr } = frame.layout
  ctx.font = `${MAXIMA.weight} ${MAXIMA.font * dpr}px ${fontFamily(frame.options.font)}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  points.forEach((point, index) => {
    const price = point.price.toFixed(frame.precision)
    const change = point.change === null ? '' : index === 0 ? ' (0.0%)' : ` (${point.change >= 0 ? '+' : ''}${(point.change * 100).toFixed(1)}%)`
    maximaLabel(ctx, frame, point.index, frame.price.yOf(point.price), price + change)
  })
}

function maximaLabel(ctx: Ctx, frame: Frame, index: number, y: number, text: string) {
  const { dpr, paneHeight } = frame.layout
  if (y < -50 || y > paneHeight + 50) return
  const colors = frame.options.colors
  const line = wickWidth(dpr)
  const x = px(frame.time.xOf(index), dpr) + (line % 2) / 2
  const level = Math.round(y * dpr) + (line % 2) / 2
  const padding = MAXIMA.padding * dpr
  const width = ctx.measureText(text).width + 2 * padding
  const height = MAXIMA.height * dpr + padding
  const toRight = frame.time.xOf(index) < MAXIMA.flip
  const end = toRight ? x + MAXIMA.leader * dpr : x - MAXIMA.leader * dpr
  const left = toRight ? end : end - width
  const top = level - height / 2
  ctx.strokeStyle = colors.crosshairLabelText
  ctx.lineWidth = line
  ctx.beginPath()
  ctx.moveTo(x, level)
  ctx.lineTo(end, level)
  ctx.stroke()
  ctx.fillStyle = colors.crosshairLabelText
  ctx.beginPath()
  ctx.arc(x, level, MAXIMA.dot * dpr, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillStyle = withAlpha(colors.crosshairLabel, MAXIMA.backdrop)
  ctx.beginPath()
  ctx.roundRect(left, top, width, height, MAXIMA.radius * dpr)
  ctx.fill()
  ctx.fillStyle = colors.crosshairLabelText
  ctx.fillText(text, left + width / 2, top + height / 2 + dpr)
}

/** 现价线与现价标签的颜色：最新一根涨用涨色、跌用跌色。 */
export const lastPriceColor = (options: ChartOptions, bar: Bar) => bar.close >= bar.open ? options.colors.up : options.colors.down

function lastColor(frame: Frame) {
  return lastPriceColor(frame.options, frame.last ?? frame.bars[frame.bars.length - 1])
}

const hasLine = (mode: AxisLabelMode) => mode === 'line' || mode === 'both'
const hasLabel = (mode: AxisLabelMode) => mode === 'label' || mode === 'both'
const extremeColor = (options: ChartOptions, point: Extreme) => point.type === 'high' ? options.colors.up : options.colors.down

/** 横贯主图的虚线：现价线、最高 / 最低价线。 */
function dashedLine(ctx: Ctx, frame: Frame, price: number, color: string) {
  const { dpr, paneWidth } = frame.layout
  const y = px(frame.price.yOf(price), dpr) + 0.5
  ctx.strokeStyle = color
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([2 * dpr, 3 * dpr])
  ctx.beginPath()
  ctx.moveTo(0, y)
  ctx.lineTo(paneWidth * dpr, y)
  ctx.stroke()
  ctx.setLineDash([])
}

function drawAxes(ctx: Ctx, frame: Frame, panes: readonly PaneView[], priceTicks: readonly (readonly FadedPriceTick[])[], timeTicks: readonly FadedTimeTick[]) {
  const { layout, options, time } = frame
  const { dpr } = layout
  const colors = options.colors
  const line = Math.max(1, Math.floor(dpr))
  ctx.fillStyle = colors.background
  ctx.fillRect(px(layout.paneWidth, dpr), 0, px(layout.axisWidth, dpr) + 1, px(layout.height, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), px(layout.axisHeight, dpr) + 1)
  ctx.fillStyle = colors.axisLine
  ctx.fillRect(px(layout.paneWidth, dpr), 0, line, px(layout.paneHeight, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), line)
  for (const pane of panes.slice(0, -1)) ctx.fillRect(0, px(pane.top + pane.height, dpr), px(layout.width, dpr), Math.max(line, px(PANE_SEPARATOR, dpr)))
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.text
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  panes.forEach((pane, index) => {
    for (const tick of priceTicks[index] ?? []) {
      const y = pane.price.yOf(tick.price)
      if (y < 6 || y > pane.height - 6) continue
      ctx.globalAlpha = tick.alpha
      ctx.fillText(pane.format(tick.price), px(layout.paneWidth + PILL.notch + PILL.padding, dpr), px(pane.top + y, dpr))
    }
  })
  ctx.textAlign = 'center'
  for (const tick of timeTicks) {
    const x = time.xOf(tick.index)
    if (x < 0 || x > layout.paneWidth) continue
    ctx.globalAlpha = tick.alpha
    ctx.fillText(tick.label, px(x, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr))
  }
  ctx.globalAlpha = 1
}

/** title：价格前面的名字（如「最高」），往左伸进图里，照 OpenMarket 的 High / Low 标签。 */
type AxisLabel = { y: number; lines: string[]; title?: string; background: string; color: string; fade?: Frame['labelFade'] }

const LABEL_LINE = 14
const labelHeight = (lines: readonly string[]) => LABEL_LINE * lines.length + 4
/** 价格轴标签照 OpenMarket 的价格胶囊：左边一个指向价格线的小三角（6px），圆角 3px，字 600 粗、左右留 5px。 */
const PILL = { notch: 6, radius: 3, inset: 3, padding: 5, weight: 600 }

/** 价格轴要多宽：最宽的胶囊文字（粗体）加三角、两边留白和右侧间隙。 */
export const axisWidthFor = (textWidth: number) => Math.ceil(textWidth + PILL.notch + PILL.padding * 2 + PILL.inset)
export const pillFont = (font: string, dpr: number) => `${PILL.weight} ${scaleFont(font, dpr)}`

/** 价格轴标签互相让位（照 lightweight-charts 的 fixLabelOverlap）：按 y 排序，从上往下推开，超出底边再往上推回。返回各标签顶边。 */
export function placeLabels(labels: readonly { y: number; lines: readonly string[] }[], height: number): number[] {
  const order = labels.map((label, index) => ({ index, height: labelHeight(label.lines), top: label.y - labelHeight(label.lines) / 2 })).sort((a, b) => a.top - b.top)
  let bottom = 0
  for (const item of order) { item.top = Math.max(item.top, bottom); bottom = item.top + item.height }
  let limit = height
  for (let k = order.length - 1; k >= 0; k--) { order[k].top = Math.max(0, Math.min(order[k].top, limit - order[k].height)); limit = order[k].top }
  const tops = new Array<number>(labels.length)
  for (const item of order) tops[item.index] = item.top
  return tops
}

function paintLabel(ctx: Ctx, frame: Frame, top: number, label: AxisLabel) {
  const { layout } = frame
  const { dpr } = layout
  const height = labelHeight(label.lines)
  ctx.font = pillFont(frame.options.font, dpr)
  const title = label.title ? ctx.measureText(label.title).width / dpr + PILL.padding * 2 : 0
  const left = px(layout.paneWidth - title, dpr)
  const body = px(layout.paneWidth - title + PILL.notch, dpr)
  const right = px(layout.paneWidth + layout.axisWidth - PILL.inset, dpr)
  const y0 = px(top, dpr)
  const y1 = px(top + height, dpr)
  const r = Math.min(px(PILL.radius, dpr), (y1 - y0) / 2)
  const notch = Math.min(px(5.5, dpr), (y1 - y0) / 4)
  const middle = px(top + LABEL_LINE / 2 + 2, dpr)
  const shape = () => {
    ctx.beginPath()
    ctx.moveTo(body + r, y0)
    ctx.lineTo(right - r, y0)
    ctx.arcTo(right, y0, right, y0 + r, r)
    ctx.lineTo(right, y1 - r)
    ctx.arcTo(right, y1, right - r, y1, r)
    ctx.lineTo(body + r, y1)
    ctx.arcTo(body, y1, body, y1 - r, r)
    ctx.lineTo(body, middle + notch)
    ctx.lineTo(left, middle)
    ctx.lineTo(body, middle - notch)
    ctx.lineTo(body, y0 + r)
    ctx.arcTo(body, y0, body + r, y0, r)
    ctx.closePath()
  }
  shape()
  ctx.fillStyle = label.background
  ctx.fill()
  if (label.fade && label.fade.progress < 1) {
    ctx.globalAlpha = 1 - label.fade.progress
    ctx.fillStyle = label.fade.from
    ctx.fill()
    ctx.globalAlpha = 1
  }
  ctx.fillStyle = label.color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  if (label.title) {
    ctx.fillText(label.title, body + px(PILL.padding, dpr), px(top + 2 + LABEL_LINE / 2, dpr))
    ctx.fillStyle = withAlpha(label.color, 0.25)
    ctx.fillRect(px(layout.paneWidth + PILL.notch, dpr), y0 + px(3, dpr), Math.max(1, Math.floor(dpr)), y1 - y0 - px(6, dpr))
    ctx.fillStyle = label.color
  }
  label.lines.forEach((text, index) => ctx.fillText(text, px(layout.paneWidth + PILL.notch + PILL.padding, dpr), px(top + 2 + LABEL_LINE * index + LABEL_LINE / 2, dpr)))
}

function axisLabel(ctx: Ctx, frame: Frame, y: number, lines: string[], background: string, color: string) {
  paintLabel(ctx, frame, placeLabels([{ y, lines }], frame.layout.paneHeight)[0], { y, lines, background, color })
}

/** 一格价格轴上的全部值标签：指标各线的最新值 + 主图现价（画在最上层）。 */
function drawValueLabels(ctx: Ctx, frame: Frame, pane: PaneView) {
  const labels: AxisLabel[] = []
  for (const study of pane.studies) {
    if (!study.visible) continue
    for (const plot of study.output.plots) {
      const last = plot.values.length - 1
      const value = plot.values[last]
      if (value === null || value === undefined) continue
      const background = withAlpha(plot.colors?.[last] ?? plot.color, 1)
      labels.push({ y: frame.price.yOf(value), lines: [pane.format(value)], background, color: readableOn(background) })
    }
  }
  const { lastPrice, highLow } = frame.options
  if (pane.main && hasLabel(highLow)) {
    const { from, to } = frame.time.visibleRange()
    for (const point of visibleExtremes(frame.bars, from, to)) {
      const background = extremeColor(frame.options, point)
      labels.push({ y: frame.price.yOf(point.price), lines: [pane.format(point.price)], title: point.type === 'high' ? '最高' : '最低', background, color: readableOn(background) })
    }
  }
  if (pane.main && hasLabel(lastPrice.label)) labels.push(lastPriceLabel(frame))
  const tops = placeLabels(labels, frame.layout.paneHeight)
  labels.forEach((label, index) => paintLabel(ctx, frame, tops[index], label))
}

function lastPriceLabel(frame: Frame): AxisLabel {
  const shown = frame.bars[frame.bars.length - 1]
  const last = frame.last ?? shown
  const lines = [frame.price.format(last.close, frame.precision)]
  const interval = frame.options.intervalMs
  if (frame.options.lastPrice.countdown && interval !== null) {
    const left = last.time + interval - frame.now
    if (left > 0) lines.push(formatCountdown(left))
  }
  const background = lastColor(frame)
  return { y: frame.price.yOf(shown.close), lines, background, color: readableOn(background), fade: frame.labelFade }
}

/** 上层的附加物：悬停高亮的分隔线、换图型时淡出的旧画面、线类图最新点的脉冲、动量箭头（朝上 / 朝下两组的亮度）。 */
export type OverlayExtras = { separator?: number; ghost?: { image: CanvasImageSource; alpha: number } | null; pulse?: boolean; momentum?: { up: number; down: number } | null }

/** 动量箭头（照 OpenMarket）：最新 K 线右侧两个箭头，涨朝上、跌朝下，每 1.4 秒依次闪一遍。 */
function drawMomentum(ctx: Ctx, frame: Frame, up: number, down: number) {
  const { layout, options, bars, time } = frame
  if (bars.length === 0) return
  const pane = panesOf(frame)[0]
  const { dpr } = layout
  const spec = MOTION.momentum
  const index = bars.length - 1
  const unit = dpr * Math.min(2, Math.max(0.85, time.barSpacing / 16))
  const x = (time.xOf(index) + time.barSpacing / 2) * dpr + spec.gap * unit
  const y = (pane.top + pane.price.yOf(bars[index].close)) * dpr
  const phase = (frame.now % spec.cycleMs) / spec.cycleMs
  const half = spec.half * unit
  const height = spec.height * unit
  const spacing = spec.spacing * unit
  const offset = spec.offset * unit
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, px(pane.top, dpr), px(layout.paneWidth, dpr), px(pane.height, dpr))
  ctx.clip()
  ctx.strokeStyle = withAlpha(options.colors.crosshairLabelText, spec.alpha)
  ctx.lineWidth = spec.line * unit
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  // sign = -1 画朝上的一组（下面那个先亮），+1 画朝下的一组。
  const chevrons = (sign: -1 | 1, strength: number) => {
    if (strength < 0.01) return
    for (let n = 0; n < 2; n++) {
      const r = phase - spec.stagger * n
      ctx.globalAlpha = strength * (spec.floor + (1 - spec.floor) * (r >= 0 && r < spec.window ? Math.sin((r / spec.window) * Math.PI) : 0))
      const tip = y + sign * (n * spacing - spacing / 2) + sign * offset
      ctx.beginPath()
      ctx.moveTo(x - half, tip - sign * height)
      ctx.lineTo(x, tip)
      ctx.lineTo(x + half, tip - sign * height)
      ctx.stroke()
    }
  }
  chevrons(-1, up)
  chevrons(1, down)
  ctx.restore()
}

const PULSE_SERIES = new Set(['line', 'lineMarkers', 'step', 'area', 'baseline'])

/** 这张图要不要画脉冲（上层要不要一直刷新）。 */
export const wantsPulse = (options: ChartOptions, count: number) => options.lastPrice.pulse && count > 0 && PULSE_SERIES.has(options.seriesType)

/** 线类图最新一点的呼吸脉冲（照 OpenMarket）：实心点 + 光晕，每 1.5 秒向外扩一圈。 */
function drawPulse(ctx: Ctx, frame: Frame) {
  const { layout, options, bars } = frame
  if (!wantsPulse(options, bars.length)) return
  const pane = panesOf(frame)[0]
  const index = bars.length - 1
  const x = frame.time.xOf(index)
  const y = pane.top + pane.price.yOf(bars[index].close)
  if (x < 0 || x > layout.paneWidth || y < pane.top || y > pane.top + pane.height) return
  const { dpr } = layout
  const spec = MOTION.pulse
  const color = options.colors.line
  const phase = frame.now % spec.intervalMs
  ctx.save()
  ctx.beginPath()
  ctx.rect(0, px(pane.top, dpr), px(layout.paneWidth, dpr), px(pane.height, dpr))
  ctx.clip()
  if (phase < spec.durationMs) {
    const p = easeOutCubic(phase / spec.durationMs)
    ctx.strokeStyle = withAlpha(color, spec.alpha * (1 - p))
    ctx.lineWidth = spec.width * dpr
    ctx.beginPath()
    ctx.arc(x * dpr, y * dpr, (spec.startRadius + spec.expand * p) * dpr, 0, Math.PI * 2)
    ctx.stroke()
  }
  ctx.fillStyle = withAlpha(color, 0.25)
  ctx.beginPath()
  ctx.arc(x * dpr, y * dpr, spec.outerRadius * dpr, 0, Math.PI * 2)
  ctx.fill()
  ctx.shadowColor = color
  ctx.shadowBlur = spec.glow * dpr
  ctx.fillStyle = color
  ctx.beginPath()
  ctx.arc(x * dpr, y * dpr, spec.innerRadius * dpr, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()
}

/** 十字线：竖线贯穿所有窗格，横线和价格标签只在光标所在那格（照 TradingView）。 */
export function drawOverlay(ctx: Ctx, frame: Frame, crosshair: Crosshair | null, extras: OverlayExtras = {}) {
  const { layout, options } = frame
  const { dpr } = layout
  ctx.clearRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  const panes = panesOf(frame)
  if (extras.ghost && extras.ghost.alpha > 0) {
    ctx.globalAlpha = extras.ghost.alpha
    ctx.drawImage(extras.ghost.image, 0, 0)
    ctx.globalAlpha = 1
  }
  if (extras.pulse) drawPulse(ctx, frame)
  if (extras.momentum && options.lastPrice.momentum) drawMomentum(ctx, frame, extras.momentum.up, extras.momentum.down)
  const separator = extras.separator ?? -1
  if (separator >= 0 && separator < panes.length - 1) {
    const pane = panes[separator]
    ctx.fillStyle = withAlpha(options.colors.crosshair, 0.35)
    ctx.fillRect(0, px(pane.top + pane.height - 1, dpr), px(layout.width, dpr), px(PANE_SEPARATOR + 2, dpr))
  }
  if (!crosshair || options.crosshair.mode === 'hidden' || frame.bars.length === 0) return
  const bar = frame.bars[crosshair.index]
  if (!bar) return
  const x = frame.time.xOf(crosshair.index)
  const colors = options.colors
  const hovered = paneAt(panes, crosshair.y)
  ctx.strokeStyle = colors.crosshair
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([4 * dpr, 4 * dpr])
  ctx.beginPath()
  ctx.moveTo(px(x, dpr) + 0.5, 0)
  ctx.lineTo(px(x, dpr) + 0.5, px(layout.paneHeight, dpr))
  let label: { pane: PaneView; y: number } | null = null
  if (hovered >= 0) {
    const pane = panes[hovered]
    const y = pane.main && options.crosshair.mode === 'magnet' ? pane.price.yOf(bar.close) : crosshair.y - pane.top
    ctx.moveTo(0, px(pane.top + y, dpr) + 0.5)
    ctx.lineTo(px(layout.paneWidth, dpr), px(pane.top + y, dpr) + 0.5)
    label = { pane, y }
  }
  ctx.stroke()
  ctx.setLineDash([])
  if (label) {
    ctx.save()
    ctx.translate(0, px(label.pane.top, dpr))
    axisLabel(ctx, scoped(frame, label.pane), label.y, [label.pane.format(label.pane.price.priceAt(label.y))], colors.crosshairLabel, colors.crosshairLabelText)
    ctx.restore()
  }
  const daily = options.intervalMs !== null && options.intervalMs >= 86_400_000
  const text = formatCrosshairTime(bar.time, options.timeZone, daily, options.intervalMs !== null && options.intervalMs < 60_000)
  ctx.font = scaleFont(options.font, dpr)
  const width = ctx.measureText(text).width / dpr + 16
  const left = Math.min(Math.max(0, x - width / 2), layout.paneWidth - width)
  ctx.fillStyle = colors.crosshairLabel
  ctx.fillRect(px(left, dpr), px(layout.paneHeight, dpr), px(width, dpr), px(layout.axisHeight, dpr))
  ctx.fillStyle = colors.crosshairLabelText
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, px(left + width / 2, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr))
}

// —— 指标 ——

/** 指标画到的逻辑序号范围：可见范围两侧各多一根，右边包括未来（一目均衡表的云）。 */
function studyRange(frame: Frame) {
  const { from } = frame.time.visibleRange()
  return { from: from - 1, to: Math.ceil(frame.time.indexAt(frame.layout.paneWidth)) + 1 }
}

/** 某个画在逻辑序号 j 的点：数据下标 = j − offset。 */
function pointAt(plot: Plot, target: number): number | null {
  const value = plot.values[target - (plot.offset ?? 0)]
  return value === undefined ? null : value
}

export function drawStudy(ctx: Ctx, frame: Frame, output: StudyOutput) {
  const { dpr, paneWidth } = frame.layout
  const { price } = frame
  const range = studyRange(frame)
  const width = px(paneWidth, dpr)
  for (const band of output.levelBands) {
    const a = px(price.yOf(band.from), dpr)
    const b = px(price.yOf(band.to), dpr)
    ctx.fillStyle = band.color
    ctx.fillRect(0, Math.min(a, b), width, Math.abs(b - a))
  }
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  for (const level of output.levels) {
    const y = px(price.yOf(level.value), dpr) + 0.5
    ctx.strokeStyle = level.color
    ctx.setLineDash(level.dashed ? [4 * dpr, 4 * dpr] : [])
    ctx.beginPath()
    ctx.moveTo(0, y)
    ctx.lineTo(width, y)
    ctx.stroke()
  }
  ctx.setLineDash([])
  const byKey = new Map(output.plots.map((plot) => [plot.key, plot]))
  for (const band of output.bands) {
    const upper = byKey.get(band.upper)
    const lower = byKey.get(band.lower)
    if (upper && lower) fillBetween(ctx, frame, upper, lower, band.color, range)
  }
  for (const plot of output.plots) {
    if (plot.kind === 'line' || plot.kind === 'step') strokePlot(ctx, frame, plot, range)
    else if (plot.kind === 'circles') dotPlot(ctx, frame, plot, range)
    else barPlot(ctx, frame, plot, range)
  }
}

/** 两条线之间填色，遇到空值断开。 */
function fillBetween(ctx: Ctx, frame: Frame, upper: Plot, lower: Plot, color: string, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  let run: { x: number; top: number; bottom: number }[] = []
  const flush = () => {
    if (run.length > 1) {
      ctx.beginPath()
      run.forEach((point, index) => index === 0 ? ctx.moveTo(point.x, point.top) : ctx.lineTo(point.x, point.top))
      for (let index = run.length - 1; index >= 0; index--) ctx.lineTo(run[index].x, run[index].bottom)
      ctx.closePath()
      ctx.fill()
    }
    run = []
  }
  ctx.fillStyle = color
  for (let target = range.from; target <= range.to; target++) {
    const a = pointAt(upper, target)
    const b = pointAt(lower, target)
    if (a === null || b === null) { flush(); continue }
    run.push({ x: frame.time.xOf(target) * dpr, top: frame.price.yOf(a) * dpr, bottom: frame.price.yOf(b) * dpr })
  }
  flush()
}

function strokePlot(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  ctx.strokeStyle = plot.color
  ctx.lineWidth = (plot.width ?? 1.5) * dpr
  ctx.lineJoin = 'round'
  ctx.beginPath()
  let drawing = false
  let previousY = 0
  for (let target = range.from; target <= range.to; target++) {
    const value = pointAt(plot, target)
    if (value === null) { drawing = false; continue }
    const x = frame.time.xOf(target) * dpr
    const y = frame.price.yOf(value) * dpr
    if (!drawing) ctx.moveTo(x, y)
    else if (plot.kind === 'step') { ctx.lineTo(x, previousY); ctx.lineTo(x, y) } else ctx.lineTo(x, y)
    drawing = true
    previousY = y
  }
  ctx.stroke()
}

function dotPlot(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  const radius = Math.max(1.5, Math.min(3, frame.time.barSpacing * 0.2)) * dpr
  for (let target = range.from; target <= range.to; target++) {
    const value = pointAt(plot, target)
    if (value === null) continue
    ctx.fillStyle = plot.colors?.[target - (plot.offset ?? 0)] ?? plot.color
    ctx.beginPath()
    ctx.arc(frame.time.xOf(target) * dpr, frame.price.yOf(value) * dpr, radius, 0, Math.PI * 2)
    ctx.fill()
  }
}

/** 柱状：从 0 画到值（MACD 柱、成交量、Delta）。 */
function barPlot(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  const width = plot.kind === 'histogram' ? barWidth(frame) : barWidth(frame, 0.6)
  const zero = px(frame.price.yOf(0), dpr)
  for (let target = range.from; target <= range.to; target++) {
    const value = pointAt(plot, target)
    if (value === null) continue
    const y = px(frame.price.yOf(value), dpr)
    ctx.fillStyle = plot.colors?.[target - (plot.offset ?? 0)] ?? plot.color
    ctx.fillRect(barLeft(frame, target, width), Math.min(y, zero), width, Math.max(1, Math.abs(zero - y)))
  }
}
