import type { PriceScale } from './price-scale'
import type { TimeScale } from './time-scale'
import { formatCrosshairTime, pickTimeTicks } from './time-ticks'
import type { Bar, ChartOptions } from './types'

// 绘制：主层（背景、网格、成交量、序列、现价线、坐标轴）与十字线层分开，十字线移动只重画上层。
// 全部在设备像素里画（坐标 × dpr 再取整），线条与实体边缘清晰。

export type Layout = { width: number; height: number; paneWidth: number; paneHeight: number; axisWidth: number; axisHeight: number; dpr: number }

export type Frame = {
  bars: readonly Bar[]
  time: TimeScale
  price: PriceScale
  options: ChartOptions
  precision: number
  layout: Layout
  now: number
}

export type Crosshair = { index: number; y: number }

type Ctx = CanvasRenderingContext2D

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

function visibleExtent(frame: Frame) {
  const { from, to } = frame.time.visibleRange()
  let volume = 0
  for (let index = from; index <= to; index++) volume = Math.max(volume, frame.bars[index]?.volume ?? 0)
  return { from, to, volume }
}

export function drawMain(ctx: Ctx, frame: Frame) {
  const { layout, options, time, price } = frame
  const { dpr } = layout
  const colors = options.colors
  ctx.fillStyle = colors.background
  ctx.fillRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  if (frame.bars.length === 0) return
  const extent = visibleExtent(frame)
  const priceTicks = price.ticks(PRICE_TICK_SPACING)
  const timeTicks = pickTimeTicks(
    frame.bars.slice(extent.from, extent.to + 1).map((bar, offset) => ({ index: extent.from + offset, time: bar.time, x: time.xOf(extent.from + offset) })),
    options.timeZone, TIME_LABEL_DISTANCE, frame.bars[extent.from - 1]?.time ?? null,
  )

  const paneW = px(layout.paneWidth, dpr)
  const paneH = px(layout.paneHeight, dpr)
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.strokeStyle = colors.grid
  ctx.beginPath()
  if (options.grid === 'both' || options.grid === 'horizontal') for (const tick of priceTicks) { const y = px(tick.y, dpr) + 0.5; ctx.moveTo(0, y); ctx.lineTo(paneW, y) }
  if (options.grid === 'both' || options.grid === 'vertical') for (const tick of timeTicks) { const x = px(tick.x, dpr) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, paneH) }
  ctx.stroke()

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, paneW, paneH)
  ctx.clip()
  if (options.volume.visible && options.seriesType !== 'volumeBars') drawVolume(ctx, frame, extent)
  drawSeries(ctx, frame, extent)
  if (options.lastPrice.line && options.lastPrice.label !== 'off' && options.lastPrice.label !== 'label') drawLastPriceLine(ctx, frame)
  ctx.restore()

  drawAxes(ctx, frame, priceTicks, timeTicks)
  if (options.lastPrice.label === 'label' || options.lastPrice.label === 'both') drawLastPriceLabel(ctx, frame)
}

function barWidth(frame: Frame, ratio = 0.8) {
  const { dpr } = frame.layout
  let width = Math.max(1, Math.floor(frame.time.barSpacing * dpr * ratio))
  if (width > 2 && width % 2 === 0) width -= 1
  return width
}

function drawVolume(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }) {
  if (extent.volume <= 0) return
  const { dpr, paneHeight } = frame.layout
  const area = paneHeight * frame.options.volume.height
  const width = barWidth(frame)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const height = Math.max(1, Math.round((bar.volume / extent.volume) * area * dpr))
    const x = px(frame.time.xOf(index), dpr) - Math.floor(width / 2)
    ctx.fillStyle = bar.close >= bar.open ? frame.options.colors.volumeUp : frame.options.colors.volumeDown
    ctx.fillRect(x, px(paneHeight, dpr) - height, width, height)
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

function drawCandles(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }, hollow: boolean, byVolume = false) {
  const { dpr } = frame.layout
  const colors = frame.options.colors
  const full = barWidth(frame)
  const wick = Math.max(1, Math.floor(dpr))
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const up = bar.close >= bar.open
    const trendUp = hollow ? bar.close >= (frame.bars[index - 1]?.close ?? bar.open) : up
    const xc = px(frame.time.xOf(index), dpr)
    const yHigh = px(frame.price.yOf(bar.high), dpr)
    const yLow = px(frame.price.yOf(bar.low), dpr)
    const yOpen = px(frame.price.yOf(bar.open), dpr)
    const yClose = px(frame.price.yOf(bar.close), dpr)
    let width = full
    if (byVolume && extent.volume > 0) { width = Math.max(1, Math.round(full * Math.sqrt(bar.volume / extent.volume))); if (width > 2 && width % 2 === 0) width -= 1 }
    const top = Math.min(yHigh, yLow)
    ctx.fillStyle = trendUp ? colors.upWick : colors.downWick
    ctx.fillRect(xc - Math.floor(wick / 2), top, wick, Math.max(1, Math.abs(yLow - yHigh)))
    if (width < 2) continue
    const bodyTop = Math.min(yOpen, yClose)
    const bodyHeight = Math.max(1, Math.abs(yClose - yOpen))
    const left = xc - Math.floor(width / 2)
    if (hollow && up) {
      ctx.fillStyle = colors.background
      ctx.fillRect(left, bodyTop, width, bodyHeight)
      ctx.strokeStyle = trendUp ? colors.upBorder : colors.downBorder
      ctx.lineWidth = wick
      ctx.strokeRect(left + wick / 2, bodyTop + wick / 2, width - wick, Math.max(0, bodyHeight - wick))
      continue
    }
    ctx.fillStyle = hollow ? (trendUp ? colors.up : colors.down) : (up ? colors.upBorder : colors.downBorder)
    ctx.fillRect(left, bodyTop, width, bodyHeight)
    if (width > 2 * wick + 1 && bodyHeight > 2 * wick) {
      ctx.fillStyle = hollow ? (trendUp ? colors.up : colors.down) : (up ? colors.up : colors.down)
      ctx.fillRect(left + wick, bodyTop + wick, width - 2 * wick, bodyHeight - 2 * wick)
    }
  }
}

function drawOhlcBars(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const line = Math.max(1, Math.floor(dpr))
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
    ctx.fillRect(px(frame.time.xOf(index), dpr) - Math.floor(width / 2), y, width, Math.max(1, bottom - y))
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
    ctx.fillRect(px(frame.time.xOf(index), dpr) - Math.floor(width / 2), Math.min(yHigh, yLow), width, Math.max(1, Math.abs(yLow - yHigh)))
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

function lastColor(frame: Frame) {
  const last = frame.bars[frame.bars.length - 1]
  return last.close >= last.open ? frame.options.colors.up : frame.options.colors.down
}

function drawLastPriceLine(ctx: Ctx, frame: Frame) {
  const { dpr, paneWidth } = frame.layout
  const last = frame.bars[frame.bars.length - 1]
  const y = px(frame.price.yOf(last.close), dpr) + 0.5
  ctx.strokeStyle = lastColor(frame)
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([2 * dpr, 3 * dpr])
  ctx.beginPath()
  ctx.moveTo(0, y)
  ctx.lineTo(paneWidth * dpr, y)
  ctx.stroke()
  ctx.setLineDash([])
}

function drawAxes(ctx: Ctx, frame: Frame, priceTicks: { price: number; y: number }[], timeTicks: { x: number; label: string }[]) {
  const { layout, options, price } = frame
  const { dpr } = layout
  const colors = options.colors
  ctx.fillStyle = colors.background
  ctx.fillRect(px(layout.paneWidth, dpr), 0, px(layout.axisWidth, dpr) + 1, px(layout.height, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), px(layout.axisHeight, dpr) + 1)
  ctx.fillStyle = colors.axisLine
  ctx.fillRect(px(layout.paneWidth, dpr), 0, Math.max(1, Math.floor(dpr)), px(layout.paneHeight, dpr))
  ctx.fillRect(0, px(layout.paneHeight, dpr), px(layout.width, dpr), Math.max(1, Math.floor(dpr)))
  ctx.font = scaleFont(options.font, dpr)
  ctx.fillStyle = colors.text
  ctx.textBaseline = 'middle'
  ctx.textAlign = 'left'
  for (const tick of priceTicks) {
    if (tick.y < 6 || tick.y > layout.paneHeight - 6) continue
    ctx.fillText(price.format(tick.price, frame.precision), px(layout.paneWidth + 8, dpr), px(tick.y, dpr))
  }
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const tick of timeTicks) {
    if (tick.x < 0 || tick.x > layout.paneWidth) continue
    ctx.fillText(tick.label, px(tick.x, dpr), px(layout.paneHeight + layout.axisHeight / 2, dpr))
  }
}

function axisLabel(ctx: Ctx, frame: Frame, y: number, lines: string[], background: string, color: string) {
  const { layout } = frame
  const { dpr } = layout
  const lineHeight = 16
  const height = lineHeight * lines.length + 4
  const top = Math.min(Math.max(0, y - height / 2), layout.paneHeight - height)
  ctx.fillStyle = background
  ctx.fillRect(px(layout.paneWidth, dpr), px(top, dpr), px(layout.axisWidth, dpr), px(height, dpr))
  ctx.fillStyle = color
  ctx.font = scaleFont(frame.options.font, dpr)
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  lines.forEach((text, index) => ctx.fillText(text, px(layout.paneWidth + 8, dpr), px(top + 2 + lineHeight * index + lineHeight / 2, dpr)))
}

function drawLastPriceLabel(ctx: Ctx, frame: Frame) {
  const last = frame.bars[frame.bars.length - 1]
  const lines = [frame.price.format(last.close, frame.precision)]
  const interval = frame.options.intervalMs
  if (frame.options.lastPrice.countdown && interval !== null) {
    const left = last.time + interval - frame.now
    if (left > 0) lines.push(formatCountdown(left))
  }
  axisLabel(ctx, frame, frame.price.yOf(last.close), lines, lastColor(frame), frame.options.colors.background)
}

export function drawOverlay(ctx: Ctx, frame: Frame, crosshair: Crosshair | null) {
  const { layout, options } = frame
  const { dpr } = layout
  ctx.clearRect(0, 0, px(layout.width, dpr), px(layout.height, dpr))
  if (!crosshair || options.crosshair.mode === 'hidden' || frame.bars.length === 0) return
  const bar = frame.bars[crosshair.index]
  if (!bar) return
  const x = frame.time.xOf(crosshair.index)
  const y = options.crosshair.mode === 'magnet' ? frame.price.yOf(bar.close) : crosshair.y
  const colors = options.colors
  ctx.strokeStyle = colors.crosshair
  ctx.lineWidth = Math.max(1, Math.floor(dpr))
  ctx.setLineDash([4 * dpr, 4 * dpr])
  ctx.beginPath()
  ctx.moveTo(px(x, dpr) + 0.5, 0)
  ctx.lineTo(px(x, dpr) + 0.5, px(layout.paneHeight, dpr))
  ctx.moveTo(0, px(y, dpr) + 0.5)
  ctx.lineTo(px(layout.paneWidth, dpr), px(y, dpr) + 0.5)
  ctx.stroke()
  ctx.setLineDash([])
  axisLabel(ctx, frame, y, [frame.price.format(frame.price.priceAt(y), frame.precision)], colors.crosshairLabel, colors.crosshairLabelText)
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
