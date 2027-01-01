// SPDX-License-Identifier: AGPL-3.0-only
import type { MarkLinefill, MarkLinefillEdge, MarkPolyline } from './grid-table'
import type { MarkRect, MarkSegment, MarkShape } from './types'

// 脚本画图对象（Pine 的 line.new / label.new / box.new）→ 指标标注。内置的社区指标（oakscriptjs）与用户的 Pine 脚本
// （pine-wasm）共用这一处，画法只在 render/study-marks.ts。x 是 K 线序号（可以落在第一根之前或最后一根之后），
// 按时间定位的由调用方先换成序号。箭头线型画成实线；lower / upper 斜角的标签按正下、正上画。

export type DrawnLine = {
  x1: number
  y1: number
  x2: number
  y2: number
  color: string
  width: number
  style?: string
  extend?: 'none' | 'left' | 'right' | 'both'
}
export type DrawnLabel = {
  x: number
  /** yloc 是 abovebar / belowbar 时不用。 */
  y: number | null
  yloc?: 'price' | 'abovebar' | 'belowbar'
  text: string
  color: string
  textColor: string
  /** Pine 的 label.style_*，去掉前缀（oakscriptjs 的写法）。 */
  style: string
}
export type DrawnBox = {
  left: number
  top: number
  right: number
  bottom: number
  fill?: string
  border?: string
  borderWidth?: number
  dashed?: boolean
  extend?: 'none' | 'left' | 'right' | 'both'
  text?: string
  textColor?: string
  textAlign?: 'left' | 'center' | 'right'
}
export type DrawnPolyline = {
  points: readonly { x: number; y: number }[]
  closed?: boolean
  lineColor?: string
  fillColor?: string
  width: number
  style?: string
  curved?: boolean
}
export type DrawnLinefillEdge = {
  x1: number
  y1: number
  x2: number
  y2: number
  extend?: 'none' | 'left' | 'right' | 'both'
}
export type DrawnLinefill = {
  line1: DrawnLinefillEdge
  line2: DrawnLinefillEdge
  color: string
}
export type Drawings = {
  lines: readonly DrawnLine[]
  labels: readonly DrawnLabel[]
  boxes: readonly DrawnBox[]
  polylines?: readonly DrawnPolyline[]
  linefills?: readonly DrawnLinefill[]
}

const TIP: Record<string, MarkShape['tip']> = {
  label_down: 'down',
  label_lower_left: 'down',
  label_lower_right: 'down',
  label_up: 'up',
  label_upper_left: 'up',
  label_upper_right: 'up',
  label_left: 'left',
  label_right: 'right',
}
const GLYPH: Record<string, MarkShape['shape']> = {
  xcross: 'xcross',
  cross: 'cross',
  circle: 'circle',
  square: 'square',
  diamond: 'diamond',
  flag: 'square',
  triangleup: 'triangle-up',
  triangledown: 'triangle-down',
  arrowup: 'arrow-up',
  arrowdown: 'arrow-down',
}

function normalizeEdge(line: DrawnLinefillEdge): MarkLinefillEdge {
  let [a, b] = [
    { index: line.x1, price: line.y1 },
    { index: line.x2, price: line.y2 },
  ]
  const extend = line.extend ?? 'none'
  // 起点远在第一根之前的（脚本拿时间戳 1 当起点）收到第一根上，斜率不变；画到几十亿像素外的虚线会卡住画布。
  if (a.index > b.index) [a, b] = [b, a]
  if (a.index < 0 && b.index > 0) {
    a = { index: 0, price: a.price + ((b.price - a.price) * -a.index) / (b.index - a.index) }
  }
  return {
    from: a,
    to: b,
    ...(extend === 'none' ? {} : { extend }),
  }
}

function segment(line: DrawnLine): MarkSegment {
  const edge = normalizeEdge(line)
  return {
    ...edge,
    color: line.color,
    width: line.width,
    ...(line.style === 'dashed' ? { dashed: true } : {}),
    ...(line.style === 'dotted' ? { dotted: true } : {}),
  }
}

function shape(label: DrawnLabel): MarkShape | null {
  const bare = label.style === 'none' || label.style === 'text_outline'
  const glyph = GLYPH[label.style]
  const kind = bare ? 'text' : (glyph ?? 'label')
  const base = {
    index: label.x,
    shape: kind,
    color: label.color,
    textColor: label.textColor,
    drawn: true,
    ...(label.text ? { text: label.text } : {}),
  } as const
  if (label.yloc === 'abovebar') return { ...base, position: 'above' }
  if (label.yloc === 'belowbar') return { ...base, position: 'below' }
  if (label.y === null || !Number.isFinite(label.y)) return null
  const tip = kind === 'label' ? TIP[label.style] : undefined
  return { ...base, position: 'price', price: label.y, ...(tip ? { tip } : {}) }
}

function rect(box: DrawnBox): MarkRect {
  const [from, to] = box.left <= box.right ? [box.left, box.right] : [box.right, box.left]
  const extend = box.extend ?? 'none'
  return {
    from: extend === 'left' || extend === 'both' ? 0 : Math.max(0, from),
    to: extend === 'right' || extend === 'both' ? null : to,
    top: box.top,
    bottom: box.bottom,
    ...(box.fill ? { fill: box.fill } : {}),
    ...(box.border && box.borderWidth !== 0 ? { border: box.border, borderWidth: box.borderWidth ?? 1 } : {}),
    ...(box.dashed ? { dashed: true } : {}),
    ...(box.text ? { text: box.text } : {}),
    ...(box.textColor ? { textColor: box.textColor } : {}),
    ...(box.textAlign ? { textAlign: box.textAlign } : {}),
  }
}

function polyline(item: DrawnPolyline): MarkPolyline | null {
  const points = item.points
    .filter((point) => Number.isFinite(point.x) && Number.isFinite(point.y))
    .map((point) => ({ index: point.x, price: point.y }))
  if (points.length < 2 || (!item.lineColor && !item.fillColor)) return null
  return {
    points,
    width: item.width,
    ...(item.closed ? { closed: true } : {}),
    ...(item.lineColor ? { lineColor: item.lineColor } : {}),
    ...(item.fillColor ? { fillColor: item.fillColor } : {}),
    ...(item.style === 'dashed' ? { dashed: true } : {}),
    ...(item.style === 'dotted' ? { dotted: true } : {}),
    ...(item.curved ? { curved: true } : {}),
  }
}

function linefill(item: DrawnLinefill): MarkLinefill | null {
  const { line1, line2 } = item
  if (
    ![line1.x1, line1.y1, line1.x2, line1.y2, line2.x1, line2.y1, line2.x2, line2.y2].every(Number.isFinite) ||
    !item.color
  )
    return null
  return {
    line1: normalizeEdge(line1),
    line2: normalizeEdge(line2),
    color: item.color,
  }
}

/** 画图对象译成标注；没有的那一样不带键。 */
export function drawingMarks(drawings: Drawings): {
  segments?: MarkSegment[]
  shapes?: MarkShape[]
  rects?: MarkRect[]
  polylines?: MarkPolyline[]
  linefills?: MarkLinefill[]
} {
  const segments = drawings.lines.filter((line) => [line.x1, line.y1, line.x2, line.y2].every(Number.isFinite))
  const shapes = drawings.labels.map(shape).filter((item) => item !== null)
  const rects = drawings.boxes.filter((box) => [box.left, box.top, box.right, box.bottom].every(Number.isFinite))
  const polylines = (drawings.polylines ?? []).map(polyline).filter((item) => item !== null)
  const linefills = (drawings.linefills ?? []).map(linefill).filter((item) => item !== null)
  return {
    ...(segments.length > 0 ? { segments: segments.map(segment) } : {}),
    ...(shapes.length > 0 ? { shapes } : {}),
    ...(rects.length > 0 ? { rects: rects.map(rect) } : {}),
    ...(polylines.length > 0 ? { polylines } : {}),
    ...(linefills.length > 0 ? { linefills } : {}),
  }
}
