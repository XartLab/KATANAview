import type { Context2D } from '../kit/paint-protocol'
import type { HeatmapColors } from './heatmap-view'
import type { VisibleWindow } from './heatmap-viewport'

// 热力图的文字层：Canvas2D，叠在共用 GPU 画布上面（热力与气泡在 GPU 上画，见 @katanaview/chart/gpu 的 HeatmapLayer）。
// 画面照 ATAS Web（2026-10-07 实测，见 #32 的对照记录）：
// - 买一卖一：卖一红、买一绿的阶梯线，底下垫一道深色描边（在最亮的格子上也看得清）；最后一次之后用虚线延伸到右边；
//   价格轴上卖一红底、买一绿底标签。
// - 「现在」线：黄色竖线。
// - 盘口条：贴着价格轴从右往左伸，卖在上、买在下。
// - 成交量：底部一排细竖条，主动买、主动卖分开。
// - 十字线：虚线，坐标轴上显示价格与时间（到毫秒），没有提示框。
// 坐标轴区画实底，热力不进去，读数不受影响。

export const TIME_AXIS_HEIGHT = 22
const AXIS_PAD = 8
const MIN_PRICE_AXIS = 56
const LABEL_HEIGHT = 16
/** 价格刻度至少隔多少像素。 */
const PRICE_TICK_GAP = 24
/** 时间刻度至少隔多少像素。 */
const TIME_TICK_GAP = 96
/** 盘口条最长多少像素、占画面宽度的几成。 */
const DEPTH_MAX = 80
const DEPTH_SHARE = 0.08
/** 成交量细条区最高多少像素、占画面高度的几成。 */
const VOLUME_MAX = 48
const VOLUME_SHARE = 0.12

export type QuoteStep = { x0: number; x1: number; bid: number | null; ask: number | null }
export type DepthBar = { level: number; amount: number; side: 'bid' | 'ask' }
export type VolumeBar = { x: number; width: number; buy: number; sell: number }

export type OverlayInput = {
  width: number
  height: number
  plotWidth: number
  plotHeight: number
  window: VisibleWindow
  /** 一档多少钱（最小变动价位 × 合并档位）。 */
  levelPrice: number
  decimals: number
  colors: HeatmapColors
  font: string
  /** 「现在」线的时间；没数据是 null。 */
  now: number | null
  /** 买一卖一的阶梯（按列，像素），最后一段之后虚线延伸到 extendTo。 */
  quotes: readonly QuoteStep[] | null
  extendTo: number
  depth: readonly DepthBar[] | null
  volume: readonly VolumeBar[] | null
  crosshair: { x: number; y: number } | null
}

/** 价格轴宽度：按最长的价格标签量。 */
export function priceAxisWidth(g: Context2D, font: string, sample: string): number {
  g.font = font
  return Math.max(MIN_PRICE_AXIS, Math.ceil(g.measureText(sample).width) + AXIS_PAD * 2)
}

const STEPS = [1, 2, 5]

/** 价格刻度隔几档：1、2、5、10、20、50…里第一个让刻度隔得够开的。 */
export function priceTickEvery(pxPerLevel: number): number {
  for (let scale = 1; ; scale *= 10) {
    for (const step of STEPS) if (step * scale * pxPerLevel >= PRICE_TICK_GAP) return step * scale
  }
}

const TIME_STEPS = [100, 200, 500, 1_000, 2_000, 5_000, 10_000, 15_000, 30_000, 60_000, 120_000, 300_000, 600_000, 900_000, 1_800_000, 3_600_000]

/** 时间刻度隔多久：一串整数时长里第一个让刻度隔得够开的。 */
export function timeTickEvery(msPerPx: number): number {
  return TIME_STEPS.find((step) => step / msPerPx >= TIME_TICK_GAP) ?? TIME_STEPS[TIME_STEPS.length - 1]
}

const pad = (value: number, size = 2) => String(value).padStart(size, '0')

/** 本地时间 HH:MM:SS，带毫秒时 HH:MM:SS.mmm（ATAS Web 的格式）。 */
export function formatTime(time: number, milliseconds: boolean): string {
  const date = new Date(time)
  const base = `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
  return milliseconds ? `${base}.${pad(date.getMilliseconds(), 3)}` : base
}

/** 文字层：画在热力上面（画家已清过画布，画面那一块是 GPU 拷来的热力与气泡）。 */
export function drawOverlay(g: Context2D, input: OverlayInput): void {
  const { width, height, plotWidth, plotHeight, window, colors } = input
  const xOf = (time: number) => ((time - window.left) / (window.right - window.left)) * plotWidth
  const yOf = (level: number) => plotHeight - ((level - window.bottom) / (window.top - window.bottom)) * plotHeight
  const pxPerLevel = plotHeight / (window.top - window.bottom)
  const priceText = (level: number) => (level * input.levelPrice).toFixed(input.decimals)

  g.font = input.font
  g.textBaseline = 'middle'

  g.save()
  g.beginPath()
  g.rect(0, 0, plotWidth, plotHeight)
  g.clip()
  if (input.volume?.length) drawVolume(g, input.volume, plotHeight, colors)
  if (input.quotes?.length) drawQuotes(g, input.quotes, input.extendTo, yOf, colors)
  if (input.now !== null) {
    const x = Math.round(xOf(input.now)) + 0.5
    g.strokeStyle = colors.now
    g.lineWidth = 1
    g.beginPath()
    g.moveTo(x, 0)
    g.lineTo(x, plotHeight)
    g.stroke()
  }
  if (input.depth?.length) drawDepth(g, input.depth, plotWidth, yOf, pxPerLevel, colors)
  g.restore()

  // 价格轴。
  g.fillStyle = colors.axis
  g.fillRect(plotWidth, 0, width - plotWidth, height)
  g.fillRect(0, plotHeight, plotWidth, height - plotHeight)
  g.fillStyle = colors.grid
  g.fillRect(plotWidth, 0, 1, plotHeight)
  g.fillRect(0, plotHeight, plotWidth, 1)
  const every = priceTickEvery(pxPerLevel)
  g.fillStyle = colors.muted
  g.textAlign = 'left'
  for (let level = Math.ceil(window.bottom / every) * every; level <= window.top; level += every) {
    const y = yOf(level)
    if (y < LABEL_HEIGHT / 2 || y > plotHeight - LABEL_HEIGHT / 2) continue
    g.fillText(priceText(level), plotWidth + AXIS_PAD, y)
  }
  const last = input.quotes?.at(-1)
  if (last?.ask != null) axisLabel(g, priceText(last.ask), plotWidth, width, yOf(last.ask), colors.ask, colors.labelText)
  if (last?.bid != null) axisLabel(g, priceText(last.bid), plotWidth, width, yOf(last.bid), colors.bid, colors.labelText)

  // 时间轴。
  const msPerPx = (window.right - window.left) / plotWidth
  const step = timeTickEvery(msPerPx)
  g.fillStyle = colors.muted
  g.textAlign = 'center'
  for (let time = Math.ceil(window.left / step) * step; time <= window.right; time += step) {
    const x = xOf(time)
    if (x < 30 || x > plotWidth - 30) continue
    g.fillText(formatTime(time, step < 1_000), x, plotHeight + TIME_AXIS_HEIGHT / 2)
  }

  if (input.crosshair) drawCrosshair(g, input, yOf, priceText)
}

/** 价格轴上的彩色标签（买一、卖一、十字线）。 */
function axisLabel(g: Context2D, text: string, plotWidth: number, width: number, y: number, fill: string, ink: string) {
  g.fillStyle = fill
  g.fillRect(plotWidth + 1, Math.round(y - LABEL_HEIGHT / 2), width - plotWidth - 1, LABEL_HEIGHT)
  g.fillStyle = ink
  g.textAlign = 'left'
  g.fillText(text, plotWidth + AXIS_PAD, y)
}

function drawQuotes(g: Context2D, quotes: readonly QuoteStep[], extendTo: number, yOf: (level: number) => number, colors: HeatmapColors) {
  const trace = (side: 'bid' | 'ask') => {
    g.beginPath()
    let open = false
    let lastY = 0
    for (const step of quotes) {
      const level = step[side]
      if (level === null) { open = false; continue }
      const y = Math.round(yOf(level)) + 0.5
      if (!open) g.moveTo(step.x0, y)
      else if (y !== lastY) g.lineTo(step.x0, y)
      g.lineTo(step.x1, y)
      open = true
      lastY = y
    }
  }
  for (const side of ['ask', 'bid'] as const) {
    // 底下垫深色描边，再画彩线。
    trace(side)
    g.strokeStyle = colors.outline
    g.lineWidth = 3.5
    g.setLineDash([])
    g.stroke()
    g.strokeStyle = colors[side]
    g.lineWidth = 1.5
    g.stroke()
    const last = quotes.at(-1)!
    const level = last[side]
    if (level === null || extendTo <= last.x1) continue
    const y = Math.round(yOf(level)) + 0.5
    g.beginPath()
    g.moveTo(last.x1, y)
    g.lineTo(extendTo, y)
    g.setLineDash([6, 4])
    g.strokeStyle = colors[side]
    g.lineWidth = 1.5
    g.stroke()
    g.setLineDash([])
  }
}

function drawDepth(g: Context2D, depth: readonly DepthBar[], plotWidth: number, yOf: (level: number) => number, pxPerLevel: number, colors: HeatmapColors) {
  const largest = depth.reduce((max, bar) => Math.max(max, bar.amount), 0)
  if (largest <= 0) return
  const longest = Math.min(DEPTH_MAX, plotWidth * DEPTH_SHARE)
  const thick = Math.max(1, Math.min(pxPerLevel - 1, pxPerLevel * 0.8))
  for (const bar of depth) {
    const length = Math.max(1, (bar.amount / largest) * longest)
    g.fillStyle = bar.side === 'ask' ? colors.ask : colors.bid
    g.fillRect(plotWidth - length, yOf(bar.level) - thick / 2, length, thick)
  }
}

function drawVolume(g: Context2D, bars: readonly VolumeBar[], plotHeight: number, colors: HeatmapColors) {
  const tallest = Math.min(VOLUME_MAX, plotHeight * VOLUME_SHARE)
  const largest = bars.reduce((max, bar) => Math.max(max, bar.buy, bar.sell), 0)
  if (largest <= 0) return
  for (const bar of bars) {
    const half = Math.max(1, bar.width / 2 - 0.5)
    if (bar.buy > 0) {
      const h = (bar.buy / largest) * tallest
      g.fillStyle = colors.buy
      g.fillRect(bar.x, plotHeight - h, half, h)
    }
    if (bar.sell > 0) {
      const h = (bar.sell / largest) * tallest
      g.fillStyle = colors.sell
      g.fillRect(bar.x + half, plotHeight - h, half, h)
    }
  }
}

function drawCrosshair(g: Context2D, input: OverlayInput, yOf: (level: number) => number, priceText: (level: number) => string) {
  const { plotWidth, plotHeight, window, colors, width } = input
  const { x, y } = input.crosshair!
  if (x < 0 || x > plotWidth || y < 0 || y > plotHeight) return
  g.strokeStyle = colors.crosshair
  g.lineWidth = 1
  g.setLineDash([4, 4])
  g.beginPath()
  g.moveTo(Math.round(x) + 0.5, 0)
  g.lineTo(Math.round(x) + 0.5, plotHeight)
  g.moveTo(0, Math.round(y) + 0.5)
  g.lineTo(plotWidth, Math.round(y) + 0.5)
  g.stroke()
  g.setLineDash([])
  const level = window.bottom + ((plotHeight - y) / plotHeight) * (window.top - window.bottom)
  axisLabel(g, priceText(Math.round(level)), plotWidth, width, yOf(Math.round(level)), colors.crosshair, colors.axis)
  const time = window.left + (x / plotWidth) * (window.right - window.left)
  const text = formatTime(time, true)
  const labelWidth = g.measureText(text).width + AXIS_PAD * 2
  const left = Math.min(Math.max(0, x - labelWidth / 2), plotWidth - labelWidth)
  g.fillStyle = colors.crosshair
  g.fillRect(left, plotHeight + 1, labelWidth, TIME_AXIS_HEIGHT - 1)
  g.fillStyle = colors.axis
  g.textAlign = 'center'
  g.fillText(text, left + labelWidth / 2, plotHeight + TIME_AXIS_HEIGHT / 2)
}
