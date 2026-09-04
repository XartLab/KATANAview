// @katana/ofc drawings —— 绘图工具（Phase 4.1）的 Canvas2D 渲染 + 命中测试。
//
// 依赖方向铁律：包内不能 import 宿主 lib/。因此本模块自带与 lib/drawing-model.ts
// **结构同构**的类型（OfcDrawing / OfcDrawingAnchor / OfcDrawingType）。宿主的 lib/Drawing
// 字段形状兼容（structural typing）可直接传入，引擎 export 出的对象也可直接回喂 lib。
//
// 坐标约定：模型存**归一化 time + price**，本模块只做「映射闭包」驱动的像素渲染——
// 调用方（engine.draw()）把当前可见窗口的 xForTime/yForPrice 闭包传进来，模型零像素。
// 渲染层顺序：所有图形 clip 到绘图区（plot rect），十字光标由引擎画在绘图层之上。

import type { EngineTheme } from './types'

export type OfcDrawingType = 'marker' | 'trendline' | 'horizontal' | 'executionArrow'

export type OfcDrawingAnchor = {
  time: number
  price: number
}

export type OfcDrawing = {
  id: string
  type: OfcDrawingType
  anchors: OfcDrawingAnchor[]
  label?: string
  createdAt: number
}

/** 当前激活的绘图工具（= DrawingType 全集，引擎 draw-mode 用） */
export type DrawingTool = OfcDrawingType

/** 绘图样式：颜色缺省走主题 accent；lineWidth/markerSize 有包内默认，不改动则无视觉影响。 */
export type DrawingStyle = {
  color?: string
  lineWidth?: number
  markerSize?: number
  /** 虚线样式；缺省为实线。draft 预览用 [4,4]。 */
  lineDash?: number[]
}

/** 模型 time/price → 像素的映射闭包（引擎按当前可见窗口提供）。 */
export type DrawingMappers = {
  xForTime: (time: number) => number | null
  yForPrice: (price: number) => number | null
  /** 价格轴格式化（标注文字用）；缺省 fallback 到 toFixed(2)。 */
  priceFmt?: (price: number) => string
}

/** 命中测试结果：anchorIndex >= 0 表示命中该锚点手柄；-1 表示命中图形本体。 */
export type DrawHit = {
  drawing: OfcDrawing
  anchorIndex: number
  distance: number
}

export type Rect = { x: number; y: number; w: number; h: number }

const DEFAULT_LINE_WIDTH = 1.5
const DEFAULT_MARKER_SIZE = 6

/* ---------- 纯几何 ---------- */

export function distanceToPoint(px: number, py: number, x: number, y: number): number {
  const dx = px - x
  const dy = py - y
  return Math.hypot(dx, dy)
}

/** 点到线段距离（投影在段内取垂距，否则取最近端点距）。 */
export function distanceToSegment(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const abx = bx - ax
  const aby = by - ay
  const lenSq = abx * abx + aby * aby
  if (lenSq === 0) return distanceToPoint(px, py, ax, ay)
  let t = ((px - ax) * abx + (py - ay) * aby) / lenSq
  t = Math.max(0, Math.min(1, t))
  return distanceToPoint(px, py, ax + t * abx, ay + t * aby)
}

/** Liang-Barsky 线段裁剪到矩形；整段在矩形外返回 null。 */
export function clipLineToRect(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  rect: Rect,
): [number, number, number, number] | null {
  let t0 = 0
  let t1 = 1
  const dx = x2 - x1
  const dy = y2 - y1
  const p = [-dx, dx, -dy, dy]
  const q = [x1 - rect.x, rect.x + rect.w - x1, y1 - rect.y, rect.y + rect.h - y1]
  for (let i = 0; i < 4; i++) {
    if (p[i] === 0) {
      if (q[i] < 0) return null
      continue
    }
    const r = q[i] / p[i]
    if (p[i] < 0) {
      if (r > t1) return null
      if (r > t0) t0 = r
    } else {
      if (r < t0) return null
      if (r < t1) t1 = r
    }
  }
  return [x1 + t0 * dx, y1 + t0 * dy, x1 + t1 * dx, y1 + t1 * dy]
}

/** 把锚点投影到像素；越界/无法映射返回 null（数组保持与 anchors 等长）。 */
export function projectAnchors(drawing: OfcDrawing, mappers: DrawingMappers): Array<{ x: number; y: number } | null> {
  return drawing.anchors.map((a) => {
    const x = mappers.xForTime(a.time)
    const y = mappers.yForPrice(a.price)
    if (x === null || y === null) return null
    return { x, y }
  })
}

/* ---------- 渲染 ---------- */

/** 把线段沿两端延长 margin 像素（趋势线延伸到绘图区边缘的标准做法）。 */
function extendLine(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  margin: number,
): [number, number, number, number] {
  const dx = x2 - x1
  const dy = y2 - y1
  const len = Math.hypot(dx, dy)
  if (len === 0) return [x1, y1, x2, y2]
  const ux = dx / len
  const uy = dy / len
  return [x1 - ux * margin, y1 - uy * margin, x2 + ux * margin, y2 + uy * margin]
}

function drawTrendline(
  ctx: CanvasRenderingContext2D,
  d: OfcDrawing,
  mappers: DrawingMappers,
  style: Required<Pick<DrawingStyle, 'color' | 'lineWidth'>>,
  clip: Rect,
) {
  if (d.anchors.length < 2) return
  const pts = projectAnchors(d, mappers)
  const a = pts[0]
  const b = pts[1]
  if (!a || !b) return
  // 延伸后裁剪：趋势线贯穿整个可见区间（对齐主流终端的画法）
  const margin = clip.w + clip.h
  const [ex1, ey1, ex2, ey2] = extendLine(a.x, a.y, b.x, b.y, margin)
  const clipped = clipLineToRect(ex1, ey1, ex2, ey2, clip)
  if (!clipped) return
  ctx.beginPath()
  ctx.moveTo(clipped[0], clipped[1])
  ctx.lineTo(clipped[2], clipped[3])
  ctx.stroke()
  // 末端小圆点标记锚点视觉位置
  const r = Math.max(2, style.lineWidth + 1)
  for (const p of [a, b]) {
    ctx.beginPath()
    ctx.arc(p.x, p.y, r, 0, Math.PI * 2)
    ctx.fill()
  }
}

function drawHorizontal(
  ctx: CanvasRenderingContext2D,
  d: OfcDrawing,
  mappers: DrawingMappers,
  style: { color: string; lineWidth: number },
  clip: Rect,
  priceFmt: (p: number) => string,
) {
  const anchor = d.anchors[0]
  const y = mappers.yForPrice(anchor.price)
  if (y === null) return
  ctx.beginPath()
  ctx.moveTo(clip.x, y)
  ctx.lineTo(clip.x + clip.w, y)
  ctx.stroke()
  // 左缘标注 + 右缘价格小标签
  ctx.font = '9px ui-monospace, monospace'
  ctx.textBaseline = 'bottom'
  ctx.fillStyle = style.color
  if (d.label) {
    ctx.textAlign = 'left'
    ctx.fillText(d.label, clip.x + 4, y - 3)
  }
  ctx.textAlign = 'right'
  ctx.fillText(priceFmt(anchor.price), clip.x + clip.w - 3, y - 3)
}

function drawMarker(
  ctx: CanvasRenderingContext2D,
  d: OfcDrawing,
  mappers: DrawingMappers,
  style: { color: string; lineWidth: number; markerSize: number },
) {
  const anchor = d.anchors[0]
  const x = mappers.xForTime(anchor.time)
  const y = mappers.yForPrice(anchor.price)
  if (x === null || y === null) return
  const r = style.markerSize
  ctx.beginPath()
  ctx.arc(x, y, r, 0, Math.PI * 2)
  ctx.fill()
  ctx.strokeStyle = style.color
  ctx.lineWidth = style.lineWidth
  ctx.stroke()
  if (d.label) {
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillStyle = style.color
    ctx.fillText(d.label, x + r + 3, y - r + 2)
  }
}

function drawExecutionArrow(
  ctx: CanvasRenderingContext2D,
  d: OfcDrawing,
  mappers: DrawingMappers,
  style: { color: string; lineWidth: number; markerSize: number },
) {
  const anchor = d.anchors[0]
  const x = mappers.xForTime(anchor.time)
  const y = mappers.yForPrice(anchor.price)
  if (x === null || y === null) return
  const s = style.markerSize
  // 针形箭头：竖直杆 + 三角箭头（确定性，无方向字段也能自明）
  ctx.beginPath()
  ctx.moveTo(x, y + s)
  ctx.lineTo(x, y - s * 0.4)
  ctx.stroke()
  ctx.beginPath()
  ctx.moveTo(x - s * 0.65, y - s * 0.4)
  ctx.lineTo(x + s * 0.65, y - s * 0.4)
  ctx.lineTo(x, y - s * 1.5)
  ctx.closePath()
  ctx.fill()
  if (d.label) {
    ctx.font = '10px ui-monospace, monospace'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'bottom'
    ctx.fillStyle = style.color
    ctx.fillText(d.label, x + s + 3, y + s - 2)
  }
}

function drawOne(
  ctx: CanvasRenderingContext2D,
  d: OfcDrawing,
  mappers: DrawingMappers,
  style: { color: string; lineWidth: number; markerSize: number },
  clip: Rect,
) {
  switch (d.type) {
    case 'trendline':
      drawTrendline(ctx, d, mappers, style, clip)
      break
    case 'horizontal':
      drawHorizontal(ctx, d, mappers, style, clip, mappers.priceFmt ?? ((p) => p.toFixed(2)))
      break
    case 'marker':
      drawMarker(ctx, d, mappers, style)
      break
    case 'executionArrow':
      drawExecutionArrow(ctx, d, mappers, style)
      break
  }
}

/**
 * 渲染整个绘图层（clip 到绘图区，由引擎在十字光标之前调用）。
 * @param drawings 已完成的图形
 * @param mappers 当前可见窗口的 time/price → 像素映射
 * @param theme 引擎主题色板（accent/text 用于默认色）
 * @param style 用户/选项覆盖的样式
 */
export function renderDrawingLayer(
  ctx: CanvasRenderingContext2D,
  drawings: readonly OfcDrawing[],
  mappers: DrawingMappers,
  theme: EngineTheme,
  style: DrawingStyle,
  clip: Rect,
): void {
  if (drawings.length === 0) return
  const color = style.color ?? theme.accent
  const lineWidth = style.lineWidth ?? DEFAULT_LINE_WIDTH
  const markerSize = style.markerSize ?? DEFAULT_MARKER_SIZE
  const dash = style.lineDash ?? []

  ctx.save()
  ctx.beginPath()
  ctx.rect(clip.x, clip.y, clip.w, clip.h)
  ctx.clip()

  ctx.strokeStyle = color
  ctx.fillStyle = color
  ctx.lineWidth = lineWidth
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  ctx.setLineDash(dash)

  const resolved = { color, lineWidth, markerSize }
  for (const d of drawings) drawOne(ctx, d, mappers, resolved, clip)

  ctx.setLineDash([])
  ctx.restore()
}

/** 渲染 draw-mode 下的锚点手柄（小方块），让用户看到哪些点可拖动。 */
export function renderDrawingHandles(
  ctx: CanvasRenderingContext2D,
  drawings: readonly OfcDrawing[],
  mappers: DrawingMappers,
  theme: EngineTheme,
  size = 6,
): void {
  for (const d of drawings) {
    for (const a of d.anchors) {
      const x = mappers.xForTime(a.time)
      const y = mappers.yForPrice(a.price)
      if (x === null || y === null) continue
      ctx.fillStyle = theme.accent
      ctx.strokeStyle = theme.bg
      ctx.lineWidth = 1
      const half = size / 2
      ctx.fillRect(x - half, y - half, size, size)
      ctx.strokeRect(x - half + 0.5, y - half + 0.5, size - 1, size - 1)
    }
  }
}

/* ---------- 命中测试 ---------- */

/** 到图形本体的像素距离（不含锚点手柄）；无法映射返回 null。 */
function distanceToDrawing(d: OfcDrawing, px: number, py: number, mappers: DrawingMappers): number | null {
  switch (d.type) {
    case 'trendline': {
      if (d.anchors.length < 2) return null
      const a = d.anchors[0]
      const b = d.anchors[1]
      const ax = mappers.xForTime(a.time)
      const ay = mappers.yForPrice(a.price)
      const bx = mappers.xForTime(b.time)
      const by = mappers.yForPrice(b.price)
      if (ax === null || ay === null || bx === null || by === null) return null
      return distanceToSegment(px, py, ax, ay, bx, by)
    }
    case 'horizontal': {
      const a = d.anchors[0]
      const y = mappers.yForPrice(a.price)
      if (y === null) return null
      return Math.abs(py - y)
    }
    case 'marker':
    case 'executionArrow': {
      const a = d.anchors[0]
      const x = mappers.xForTime(a.time)
      const y = mappers.yForPrice(a.price)
      if (x === null || y === null) return null
      return distanceToPoint(px, py, x, y)
    }
    default:
      return null
  }
}

/**
 * 命中测试：先查锚点手柄（anchorIndex >= 0），再查图形本体（anchorIndex = -1）。
 * 返回距离最近者；hitRadius 内无命中返回 null。
 */
export function hitTestDrawings(
  drawings: readonly OfcDrawing[],
  px: number,
  py: number,
  mappers: DrawingMappers,
  hitRadius: number,
): DrawHit | null {
  let best: DrawHit | null = null

  for (const d of drawings) {
    // 1) 锚点手柄优先（draw-mode 拖动手柄）
    for (let i = 0; i < d.anchors.length; i++) {
      const x = mappers.xForTime(d.anchors[i].time)
      const y = mappers.yForPrice(d.anchors[i].price)
      if (x === null || y === null) continue
      const dist = distanceToPoint(px, py, x, y)
      if (dist <= hitRadius && (!best || dist < best.distance)) {
        best = { drawing: d, anchorIndex: i, distance: dist }
      }
    }
    if (best && best.drawing === d) continue // 已命中该图形锚点，本体不再参与比较
    const dist = distanceToDrawing(d, px, py, mappers)
    if (dist !== null && dist <= hitRadius && (!best || dist < best.distance)) {
      best = { drawing: d, anchorIndex: -1, distance: dist }
    }
  }

  return best
}
