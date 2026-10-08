import type { Plot, StudyOutput } from '../studies/types'
import { px, type Ctx } from './canvas'
import { barLeft, barWidth, type Frame } from './frame'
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

export function drawStudy(ctx: Ctx, frame: Frame, output: StudyOutput) {
  if (output.table) { drawTable(ctx, frame, output.table); return }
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
