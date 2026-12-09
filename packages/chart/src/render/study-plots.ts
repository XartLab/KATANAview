// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import type { Plot, StudyOutput } from '../studies/types'
import { drawCandles } from './candles'
import { px, type Ctx } from './canvas'
import { barLeft, barWidth, plainSeriesOptions, type Frame } from './frame'
import { drawOhlcBars } from './series'
import { drawTable } from './study-table'

// 指标的画法：线、阶梯、圆点、柱，两线之间填色，水平参考线与区间。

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

/** 线另起一段的那些根（换算成画布上的序号，算上平移）；没有是 null。按数组缓存成集合，每帧不重建。 */
const breakSets = new WeakMap<readonly number[], Set<number>>()
function breaksOf(plot: Plot): Set<number> | null {
  if (!plot.breaks || plot.breaks.length === 0) return null
  const offset = plot.offset ?? 0
  let set = breakSets.get(plot.breaks)
  if (!set) {
    set = new Set(plot.breaks)
    breakSets.set(plot.breaks, set)
  }
  if (offset === 0) return set
  return new Set([...set].map((index) => index + offset))
}

export function drawStudy(ctx: Ctx, frame: Frame, output: StudyOutput) {
  if (output.table) {
    drawTable(ctx, frame, output.table)
    return
  }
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
  const byKey = new Map([...(output.anchors ?? []), ...output.plots].map((plot) => [plot.key, plot]))
  for (const band of output.bands) {
    const upper = byKey.get(band.upper)
    const lower = byKey.get(band.lower)
    if (upper && lower) fillBetween(ctx, frame, upper, lower, band.color, range)
  }
  for (const plot of output.plots) {
    if (plot.kind === 'line' || plot.kind === 'step') strokePlot(ctx, frame, plot, range)
    else if (plot.kind === 'circles') dotPlot(ctx, frame, plot, range)
    else if (plot.kind === 'candles' || plot.kind === 'bars') ohlcPlot(ctx, frame, plot, range)
    else barPlot(ctx, frame, plot, range)
  }
}

/** 按 K 线涂竖条底色（Pine 的 bgcolor）：一根占一个柱间距，铺满这一格的高；画在 K 线与指标的线之下。 */
export function drawStudyBackground(ctx: Ctx, frame: Frame, output: StudyOutput) {
  const colors = output.backgrounds
  if (!colors || output.table) return
  const range = studyRange(frame)
  const { dpr, paneHeight } = frame.layout
  const spacing = frame.time.barSpacing
  const height = px(paneHeight, dpr)
  for (let index = Math.max(0, range.from); index <= Math.min(range.to, colors.length - 1); index++) {
    const color = colors[index]
    if (!color) continue
    const left = px(frame.time.xOf(index) - spacing / 2, dpr)
    const right = px(frame.time.xOf(index) + spacing / 2, dpr)
    ctx.fillStyle = color
    ctx.fillRect(left, 0, Math.max(1, right - left), height)
  }
}

/** 两条线之间填色，遇到空值断开。 */
function fillBetween(
  ctx: Ctx,
  frame: Frame,
  upper: Plot,
  lower: Plot,
  color: string,
  range: { from: number; to: number },
) {
  const { dpr } = frame.layout
  let run: { x: number; top: number; bottom: number }[] = []
  const flush = () => {
    if (run.length > 1) {
      ctx.beginPath()
      run.forEach((point, index) => (index === 0 ? ctx.moveTo(point.x, point.top) : ctx.lineTo(point.x, point.top)))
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
    if (a === null || b === null) {
      flush()
      continue
    }
    run.push({ x: frame.time.xOf(target) * dpr, top: frame.price.yOf(a) * dpr, bottom: frame.price.yOf(b) * dpr })
  }
  flush()
}

function strokePlot(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  ctx.lineWidth = (plot.width ?? 1.5) * dpr
  ctx.lineJoin = 'round'
  if (plot.colors) {
    strokeSegments(ctx, frame, plot, range)
    return
  }
  ctx.strokeStyle = plot.color
  ctx.beginPath()
  let drawing = false
  let previousY = 0
  const breaks = breaksOf(plot)
  for (let target = range.from; target <= range.to; target++) {
    const value = pointAt(plot, target)
    if (value === null) {
      drawing = false
      continue
    }
    if (breaks?.has(target)) drawing = false
    const x = frame.time.xOf(target) * dpr
    const y = frame.price.yOf(value) * dpr
    if (!drawing) ctx.moveTo(x, y)
    else if (plot.kind === 'step') {
      ctx.lineTo(x, previousY)
      ctx.lineTo(x, y)
    } else ctx.lineTo(x, y)
    drawing = true
    previousY = y
  }
  ctx.stroke()
}

/** 每段按终点那根的颜色画（ATAS 的 CVD 线按正负换色）；同色的段进一条路径。 */
function strokeSegments(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  const { dpr } = frame.layout
  const paths = new Map<string, number[]>()
  let previous: { x: number; y: number } | null = null
  const breaks = breaksOf(plot)
  for (let target = range.from; target <= range.to; target++) {
    const value = pointAt(plot, target)
    if (value === null) {
      previous = null
      continue
    }
    if (breaks?.has(target)) previous = null
    const point = { x: frame.time.xOf(target) * dpr, y: frame.price.yOf(value) * dpr }
    if (previous) {
      const color = plot.colors?.[target - (plot.offset ?? 0)] ?? plot.color
      const list = paths.get(color) ?? []
      if (plot.kind === 'step')
        list.push(previous.x, previous.y, point.x, previous.y, point.x, previous.y, point.x, point.y)
      else list.push(previous.x, previous.y, point.x, point.y)
      paths.set(color, list)
    }
    previous = point
  }
  for (const [color, list] of paths) {
    ctx.strokeStyle = color
    ctx.beginPath()
    for (let at = 0; at < list.length; at += 4) {
      ctx.moveTo(list[at], list[at + 1])
      ctx.lineTo(list[at + 2], list[at + 3])
    }
    ctx.stroke()
  }
}

/** 蜡烛、美国线（ATAS 的 Delta、累计 Delta 蜡烛）：照主图的画法，收是空的那根不画；给了每根的颜色时整根用它。 */
function ohlcPlot(ctx: Ctx, frame: Frame, plot: Plot, range: { from: number; to: number }) {
  if (!plot.ohlc) return
  const offset = plot.offset ?? 0
  const from = Math.max(0, range.from)
  const bars: Bar[] = []
  for (let target = from; target <= range.to; target++) {
    const k = target - offset
    const close = plot.values[k]
    if (close === null || close === undefined) continue
    bars[target] = {
      time: 0,
      open: plot.ohlc.open[k] ?? close,
      high: plot.ohlc.high[k] ?? close,
      low: plot.ohlc.low[k] ?? close,
      close,
      volume: 0,
    }
  }
  const view = { ...frame, bars, options: plainSeriesOptions(frame.options) }
  const paint = plot.colors ? (index: number) => plot.colors![index - offset] : undefined
  if (plot.kind === 'candles') drawCandles(ctx, view, { from, to: range.to, volume: 0 }, false, false, paint)
  else drawOhlcBars(ctx, view, { from, to: range.to }, paint)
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
