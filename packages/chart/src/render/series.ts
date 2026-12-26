// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import type { StudyMarks } from '../studies/types'
import { wickWidth } from './candle-geometry'
import { drawCandles } from './candles'
import { lineSeriesColor, px, withAlpha, type Ctx } from './canvas'
import { drawFootprint } from './footprint'
import { drawOrderFlow } from './order-flow'
import { barLeft, barUp, barWidth, type Frame } from './frame'
import { drawKagi, drawLineBreak, drawPointFigure } from './price-charts'
import { barPaint, cellsByBar } from './study-marks'
import { drawTpo } from './tpo'

// 主图序列：按图型分派（蜡烛在 candles.ts），以及成交量。

export function drawVolume(ctx: Ctx, frame: Frame, extent: { from: number; to: number; volume: number }) {
  if (extent.volume <= 0) return
  const { dpr, paneHeight } = frame.layout
  const area = paneHeight * frame.options.volume.height
  const width = barWidth(frame)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const height = Math.max(1, Math.round((bar.volume / extent.volume) * area * dpr))
    ctx.fillStyle = barUp(frame, index) ? frame.options.colors.volumeUp : frame.options.colors.volumeDown
    ctx.fillRect(barLeft(frame, index, width), px(paneHeight, dpr) - height, width, height)
  }
}

/** paint：指标给 K 线涂的颜色（照 ATAS 的 PaintBars），蜡烛类、美国线用。 */
/** marks：指标的主图标注里给 K 线涂色（barColors）与足迹格子涂色（cells）的部分在这里画。 */
export function drawSeries(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number; volume: number },
  marks: readonly StudyMarks[] = [],
) {
  const paint = barPaint(marks)
  switch (frame.options.seriesType) {
    case 'candles':
    case 'heikinAshi':
      return drawCandles(ctx, frame, extent, false, false, paint)
    case 'hollow':
      return drawCandles(ctx, frame, extent, true, false, paint)
    case 'volumeBars':
      return drawCandles(ctx, frame, extent, false, true, paint)
    case 'bars':
      return drawOhlcBars(ctx, frame, extent, paint)
    case 'columns':
      return drawColumns(ctx, frame, extent)
    case 'histogram':
      return drawHistogram(ctx, frame, extent)
    case 'highLow':
      return drawHighLow(ctx, frame, extent)
    case 'line':
    case 'lineMarkers':
    case 'step':
      return drawLine(ctx, frame, extent)
    case 'area':
      return drawArea(ctx, frame, extent)
    case 'hlcArea':
      return drawHlcArea(ctx, frame, extent)
    case 'baseline':
      return drawBaseline(ctx, frame, extent)
    case 'footprint':
      return drawFootprint(ctx, frame, extent, frame.footprints, cellsByBar(marks))
    case 'tpo':
      return drawTpo(ctx, frame, extent)
    case 'orderFlow':
      return drawOrderFlow(ctx, frame, extent)
    case 'lineBreak':
      return drawLineBreak(ctx, frame, extent)
    case 'kagi':
      return drawKagi(ctx, frame, extent)
    case 'pointFigure':
      return drawPointFigure(ctx, frame, extent)
    case 'hidden':
      // 照 ATAS 的 Hidden（help.atas.net「Chart display modes」，2026-10-10 读）：不画主图的价格，指标与对象照画；
      // 主序列的数据还在，价格轴仍按 K 线的高低缩放（图型不在 CLOSE_ONLY 里）。
      return
  }
}

/**
 * 美国线。frame.bars 里空着的那根不画；paint 给了某根的颜色时用它（指标的美国线）。
 * 线宽 options.ohlcBars.width（null 是默认的细线）；开盘、收盘短横 options.ohlcBars.openTick / closeTick 各自能关；开收相等（十字星）用 colors.doji（null 跟涨色）。
 */
export function drawOhlcBars(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number },
  paint?: (index: number) => string | null | undefined,
) {
  const { dpr } = frame.layout
  const { colors, ohlcBars } = frame.options
  const line = ohlcBars.width === null ? wickWidth(dpr) : Math.max(1, Math.round(ohlcBars.width * dpr))
  const tick = Math.max(1, Math.floor(frame.time.barSpacing * dpr * 0.35))
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const xc = px(frame.time.xOf(index), dpr)
    const yHigh = px(frame.price.yOf(bar.high), dpr)
    const yLow = px(frame.price.yOf(bar.low), dpr)
    const doji = colors.doji !== null && bar.close === bar.open
    ctx.fillStyle = paint?.(index) ?? (doji ? colors.doji! : barUp(frame, index) ? colors.up : colors.down)
    ctx.fillRect(xc - Math.floor(line / 2), Math.min(yHigh, yLow), line, Math.max(1, Math.abs(yLow - yHigh)))
    if (ohlcBars.openTick)
      ctx.fillRect(
        xc - Math.floor(line / 2) - tick,
        px(frame.price.yOf(bar.open), dpr) - Math.floor(line / 2),
        tick,
        line,
      )
    if (ohlcBars.closeTick)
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
    ctx.fillStyle =
      bar.close >= (frame.bars[index - 1]?.close ?? bar.open)
        ? withAlpha(frame.options.colors.up, 0.6)
        : withAlpha(frame.options.colors.down, 0.6)
    ctx.fillRect(barLeft(frame, index, width), y, width, Math.max(1, bottom - y))
  }
}

/** 从零线起的柱（类目轴用）：收盘价是柱的值，正的涨色往上，负的跌色往下；零线上的值画 1 像素高。 */
function drawHistogram(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const width = barWidth(frame)
  const zero = px(frame.price.yOf(0), dpr)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    if (!bar) continue
    const y = px(frame.price.yOf(bar.close), dpr)
    ctx.fillStyle = bar.close < 0 ? frame.options.colors.down : frame.options.colors.up
    ctx.fillRect(barLeft(frame, index, width), Math.min(y, zero), width, Math.max(1, Math.abs(y - zero)))
  }
}

function drawHighLow(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr } = frame.layout
  const width = barWidth(frame)
  for (let index = extent.from; index <= extent.to; index++) {
    const bar = frame.bars[index]
    const yHigh = px(frame.price.yOf(bar.high), dpr)
    const yLow = px(frame.price.yOf(bar.low), dpr)
    ctx.fillStyle = barUp(frame, index) ? frame.options.colors.up : frame.options.colors.down
    ctx.fillRect(barLeft(frame, index, width), Math.min(yHigh, yLow), width, Math.max(1, Math.abs(yLow - yHigh)))
  }
}

function closePath(
  ctx: Ctx,
  frame: Frame,
  extent: { from: number; to: number },
  value: (bar: Bar) => number,
  step = false,
  /** 描线时缺了成交的地方断开；填充要首尾相接，不断。 */
  broken = false,
) {
  const { dpr } = frame.layout
  let previousY = 0
  for (let index = extent.from; index <= extent.to; index++) {
    const x = frame.time.xOf(index) * dpr
    const y = frame.price.yOf(value(frame.bars[index])) * dpr
    if (index === extent.from || (broken && frame.bars[index - 1].gapAfter)) ctx.moveTo(x, y)
    else if (step) {
      ctx.lineTo(x, previousY)
      ctx.lineTo(x, y)
    } else ctx.lineTo(x, y)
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
  const { colors, lineWidth, lineOpacity } = frame.options
  ctx.strokeStyle = lineSeriesColor(colors)
  ctx.lineWidth = lineWidth * dpr
  ctx.lineJoin = 'round'
  ctx.globalAlpha = lineOpacity
  ctx.beginPath()
  closePath(ctx, frame, range, (bar) => bar.close, frame.options.seriesType === 'step', true)
  ctx.stroke()
  ctx.globalAlpha = 1
  if (frame.options.seriesType !== 'lineMarkers') return
  ctx.globalAlpha = lineOpacity
  // 标记不小于线宽，不然线粗了标记被线盖住。
  const radius = Math.max(2, lineWidth, Math.min(4, frame.time.barSpacing * 0.25)) * dpr
  ctx.fillStyle = lineSeriesColor(colors)
  for (let index = range.from; index <= range.to; index++) {
    ctx.beginPath()
    ctx.arc(frame.time.xOf(index) * dpr, frame.price.yOf(frame.bars[index].close) * dpr, radius, 0, Math.PI * 2)
    ctx.fill()
  }
  ctx.globalAlpha = 1
}

function drawArea(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr, paneHeight } = frame.layout
  const range = padded(frame, extent)
  const color = lineSeriesColor(frame.options.colors)
  const gradient = ctx.createLinearGradient(0, 0, 0, paneHeight * dpr)
  gradient.addColorStop(0, withAlpha(color, 0.28 * frame.options.lineOpacity))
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
    for (let index = range.to; index >= range.from; index--)
      ctx.lineTo(frame.time.xOf(index) * dpr, frame.price.yOf(lower(frame.bars[index])) * dpr)
    ctx.closePath()
    ctx.fill()
  }
  band(
    (bar) => bar.high,
    (bar) => bar.close,
    withAlpha(colors.up, 0.18),
  )
  band(
    (bar) => bar.close,
    (bar) => bar.low,
    withAlpha(colors.down, 0.18),
  )
  ctx.lineWidth = Math.max(1, dpr)
  for (const [value, color] of [
    [(bar: Bar) => bar.high, colors.up],
    [(bar: Bar) => bar.low, colors.down],
    [(bar: Bar) => bar.close, colors.text],
  ] as const) {
    ctx.strokeStyle = color
    ctx.beginPath()
    closePath(ctx, frame, range, value, false, true)
    ctx.stroke()
  }
}

/** 基线图填充的不透明度：离基准最远处与贴着基准处（依据见 drawBaseline 里的注释）。 */
const BASELINE_FILL_FAR = 0.14
const BASELINE_FILL_NEAR = 0.02

function drawBaseline(ctx: Ctx, frame: Frame, extent: { from: number; to: number }) {
  const { dpr, paneWidth, paneHeight } = frame.layout
  const range = padded(frame, extent)
  // 基准价宿主给了就按价格轴画在那个价上（落在窗格外就被夹到边上，另一边整块不上色），没给还是窗格正中。
  const basePrice = frame.options.baselinePrice
  const baseY =
    (basePrice === null ? paneHeight / 2 : Math.min(paneHeight, Math.max(0, frame.price.yOf(basePrice)))) * dpr
  const colors = frame.options.colors
  for (const [above, color] of [
    [true, colors.baselineUp ?? colors.up],
    [false, colors.baselineDown ?? colors.down],
  ] as const) {
    ctx.save()
    ctx.beginPath()
    ctx.rect(0, above ? 0 : baseY, paneWidth * dpr, above ? baseY : paneHeight * dpr - baseY)
    ctx.clip()
    // 淡填充：离基准越远越浓（远端 BASELINE_FILL_FAR，贴着基准 BASELINE_FILL_NEAR），照 lightweight-charts 基线图默认的渐变形状
    // （topFillColor1/2 是 0.28 → 0.05，2026-12-05 凭其文档的默认值，版本待核对），整体压到一半左右：原来整块 0.18 的实色在分时多日图里
    // 基准离价格远时盖住整张图、抢了价格线（K16 截图评审）。
    const gradient = ctx.createLinearGradient(0, above ? 0 : paneHeight * dpr, 0, baseY)
    gradient.addColorStop(0, withAlpha(color, BASELINE_FILL_FAR))
    gradient.addColorStop(1, withAlpha(color, BASELINE_FILL_NEAR))
    ctx.fillStyle = gradient
    ctx.beginPath()
    closePath(ctx, frame, range, (bar) => bar.close)
    ctx.lineTo(frame.time.xOf(range.to) * dpr, baseY)
    ctx.lineTo(frame.time.xOf(range.from) * dpr, baseY)
    ctx.closePath()
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = 2 * dpr
    ctx.beginPath()
    closePath(ctx, frame, range, (bar) => bar.close, false, true)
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
