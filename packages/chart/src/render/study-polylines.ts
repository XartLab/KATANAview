// SPDX-License-Identifier: AGPL-3.0-only
import type { MarkLinefillEdge, MarkPolyline } from '../studies/grid-table'
import type { StudyMarks } from '../studies/types'
import { isTransparent, type Ctx } from './canvas'
import type { Frame } from './frame'

// 脚本折线（Pine polyline.new）与线间填充（Pine linefill.new）：画在主图上，支持闭合填充、平滑曲线及边界线延伸。

type Point = { x: number; y: number }

function resolveEdge(frame: Frame, edge: MarkLinefillEdge): [Point, Point] {
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const [a, b] = edge.from.index <= edge.to.index ? [edge.from, edge.to] : [edge.to, edge.from]
  let x0 = time.xOf(a.index) * dpr
  let y0 = price.yOf(a.price) * dpr
  let x1 = time.xOf(b.index) * dpr
  let y1 = price.yOf(b.price) * dpr
  const sloped = b.index > a.index && x1 !== x0
  const slope = sloped ? (y1 - y0) / (x1 - x0) : 0
  if (sloped && (edge.extend === 'right' || edge.extend === 'both') && paneWidth * dpr > x1) {
    y1 += slope * (paneWidth * dpr - x1)
    x1 = paneWidth * dpr
  }
  if (sloped && (edge.extend === 'left' || edge.extend === 'both') && x0 > 0) {
    y0 -= slope * x0
    x0 = 0
  }
  return [
    { x: x0, y: y0 },
    { x: x1, y: y1 },
  ]
}

/** 两条线段之间的填充区域（Pine linefill.new）。 */
export function drawLinefills(ctx: Ctx, frame: Frame, list: readonly StudyMarks[]) {
  if (list.length === 0 || frame.bars.length === 0) return
  const widthPx = frame.layout.paneWidth * frame.layout.dpr
  ctx.save()
  for (const marks of list) {
    for (const fill of marks.linefills ?? []) {
      if (!fill.color || isTransparent(fill.color)) continue
      const [a0, a1] = resolveEdge(frame, fill.line1)
      const [b0, b1] = resolveEdge(frame, fill.line2)
      if (Math.max(a1.x, b1.x) < 0 || Math.min(a0.x, b0.x) > widthPx) continue
      ctx.fillStyle = fill.color
      ctx.beginPath()
      ctx.moveTo(a0.x, a0.y)
      ctx.lineTo(a1.x, a1.y)
      ctx.lineTo(b1.x, b1.y)
      ctx.lineTo(b0.x, b0.y)
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.restore()
}

function tracePolyline(ctx: Ctx, points: readonly Point[], closed: boolean, curved: boolean) {
  ctx.beginPath()
  ctx.moveTo(points[0].x, points[0].y)
  if (!curved || points.length < 3) {
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y)
    if (closed) ctx.closePath()
    return
  }
  const n = points.length
  const segments = closed ? n : n - 1
  for (let i = 0; i < segments; i++) {
    const p0 = closed ? points[(i - 1 + n) % n] : points[Math.max(0, i - 1)]
    const p1 = points[i]
    const p2 = points[(i + 1) % n]
    const p3 = closed ? points[(i + 2) % n] : points[Math.min(n - 1, i + 2)]
    const cp1x = p1.x + (p2.x - p0.x) / 6
    const cp1y = p1.y + (p2.y - p0.y) / 6
    const cp2x = p2.x - (p3.x - p1.x) / 6
    const cp2y = p2.y - (p3.y - p1.y) / 6
    ctx.bezierCurveTo(cp1x, cp1y, cp2x, cp2y, p2.x, p2.y)
  }
  if (closed) ctx.closePath()
}

function drawPolyline(ctx: Ctx, frame: Frame, item: MarkPolyline) {
  if (item.points.length < 2) return
  const { dpr, paneWidth } = frame.layout
  const { time, price } = frame
  const points: Point[] = item.points.map((point) => ({
    x: time.xOf(point.index) * dpr,
    y: price.yOf(point.price) * dpr,
  }))
  let minX = Infinity
  let maxX = -Infinity
  for (const point of points) {
    if (point.x < minX) minX = point.x
    if (point.x > maxX) maxX = point.x
  }
  if (maxX < 0 || minX > paneWidth * dpr) return
  const closed = item.closed === true
  const curved = item.curved === true
  tracePolyline(ctx, points, closed, curved)
  if (item.fillColor && !isTransparent(item.fillColor)) {
    ctx.fillStyle = item.fillColor
    ctx.fill()
  }
  if (item.lineColor && !isTransparent(item.lineColor) && item.width > 0) {
    const line = Math.max(1, Math.round(item.width * dpr))
    ctx.strokeStyle = item.lineColor
    ctx.lineWidth = line
    ctx.lineJoin = 'round'
    ctx.lineCap = 'round'
    ctx.setLineDash(item.dashed ? [2 * line, 3 * line] : item.dotted ? [line, 2 * line] : [])
    ctx.stroke()
    ctx.setLineDash([])
  }
}

/** 折线标注（Pine polyline.new）。 */
export function drawPolylines(ctx: Ctx, frame: Frame, list: readonly StudyMarks[]) {
  if (list.length === 0 || frame.bars.length === 0) return
  ctx.save()
  for (const marks of list) {
    for (const item of marks.polylines ?? []) drawPolyline(ctx, frame, item)
  }
  ctx.restore()
}
