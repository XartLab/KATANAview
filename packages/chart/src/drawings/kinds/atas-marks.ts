// SPDX-License-Identifier: AGPL-3.0-only
/*
 * ATAS 图上标记与高亮区的几何（#865）：圆点 / 菱形 / 方块、文字标签、左右价格签、横竖高亮带。
 * 参照 ATAS X 8.0.15 的 Chart Marker 与 Highlight 对象（只照文档与截图，没读它的代码）；
 * 场景（scene/atas-marks.ts）和命中测试（hit-tests.ts）共用这里的版面。
 */
import { HANDLE_RADIUS, HIT_TOLERANCE, type HitResult, type Pt } from '../shared'
import type { Coords } from '../coords'
import type { Drawing } from '../types'
import { measureTextStyled } from './tv-text'

/** 圆点、菱形、方块的半径（CSS 像素）。 */
export const MARK_R = 7
/** 标签、价格签的尾巴长度。 */
const TAIL = 8
const LABEL_PAD_X = 8
export const LABEL_DEFAULT_TEXT = 'Label'

export type MarkSide = 'above' | 'right' | 'left'

/** 价格签的数字：小数位跟坐标系的最小跳动单位走（跟价格标签一致）。 */
export function markPriceText(price: number, coords: Coords | null): string {
  const pip = coords?.pipSize() ?? 0.01
  return price.toFixed(Math.max(0, Math.min(8, Math.round(-Math.log10(pip)))))
}

/** 标签、价格签的字：价格签写落点的价格，标签写 text（没写过是默认字）。 */
export function markText(d: Drawing, coords: Coords | null): string {
  if (d.kind === 'marker-label') return d.text && d.text.length > 0 ? d.text : LABEL_DEFAULT_TEXT
  return markPriceText(d.points[0].price, coords)
}

export function markSide(kind: Drawing['kind']): MarkSide {
  return kind === 'marker-price-right' ? 'right' : kind === 'marker-price-left' ? 'left' : 'above'
}

export type TextMarkLayout = {
  /** 带尾巴的外框（多边形顶点，尖端在落点上）。 */
  outline: Pt[]
  box: { left: number; top: number; width: number; height: number }
  /** 字的位置（水平居中、垂直居中）。 */
  textX: number
  textY: number
}

/**
 * 文字签的版面：标签在落点上方（尾巴朝下），右价格签在落点右边（尾巴朝左），左价格签在左边（尾巴朝右）。
 * 尾巴的尖端就是落点。
 */
export function textMarkLayout(text: string, c: Pt, fs: number, side: MarkSide): TextMarkLayout {
  const width = Math.round(measureTextStyled(text, fs, true, false) + 2 * LABEL_PAD_X)
  const height = Math.ceil(fs) + 10
  if (side === 'above') {
    const left = c.x - width / 2
    const top = c.y - TAIL - height
    const bottom = top + height
    return {
      outline: [
        { x: left, y: top },
        { x: left + width, y: top },
        { x: left + width, y: bottom },
        { x: c.x + 5, y: bottom },
        { x: c.x, y: c.y },
        { x: c.x - 5, y: bottom },
        { x: left, y: bottom },
      ],
      box: { left, top, width, height },
      textX: c.x,
      textY: top + height / 2,
    }
  }
  const top = c.y - height / 2
  const bottom = top + height
  if (side === 'right') {
    const left = c.x + TAIL
    return {
      outline: [
        { x: c.x, y: c.y },
        { x: left, y: c.y - 5 },
        { x: left, y: top },
        { x: left + width, y: top },
        { x: left + width, y: bottom },
        { x: left, y: bottom },
        { x: left, y: c.y + 5 },
      ],
      box: { left, top, width, height },
      textX: left + width / 2,
      textY: c.y,
    }
  }
  const right = c.x - TAIL
  const left = right - width
  return {
    outline: [
      { x: c.x, y: c.y },
      { x: right, y: c.y + 5 },
      { x: right, y: bottom },
      { x: left, y: bottom },
      { x: left, y: top },
      { x: right, y: top },
      { x: right, y: c.y - 5 },
    ],
    box: { left, top, width, height },
    textX: left + width / 2,
    textY: c.y,
  }
}

/** 高亮带的屏幕范围：价格带横贯整个绘图区，时间带竖贯整个绘图区。 */
export function highlightRect(kind: 'highlight-y' | 'highlight-x', pts: Pt[], w: number, h: number) {
  const [a, b] = pts
  if (kind === 'highlight-y') {
    const top = Math.min(a.y, b.y)
    return { x: 0, y: top, w, h: Math.abs(a.y - b.y) }
  }
  const left = Math.min(a.x, b.x)
  return { x: left, y: 0, w: Math.abs(a.x - b.x), h }
}

const HANDLE_R = HANDLE_RADIUS + HIT_TOLERANCE

/** 高亮带的把手圆点：价格带的两个在窗格中线上、各在一条边上；时间带的在窗格半高处、各在一条边上。 */
export function highlightAnchors(kind: 'highlight-y' | 'highlight-x', pts: Pt[], w: number, h: number): Pt[] {
  return kind === 'highlight-y' ? pts.map((p) => ({ x: w / 2, y: p.y })) : pts.map((p) => ({ x: p.x, y: h / 2 }))
}

export function highlightHit(
  kind: 'highlight-y' | 'highlight-x',
  pts: Pt[],
  cursor: Pt,
  w: number,
  h: number,
): HitResult | null {
  const anchors = highlightAnchors(kind, pts, w, h)
  for (let i = 0; i < anchors.length; i++) {
    if (Math.hypot(anchors[i].x - cursor.x, anchors[i].y - cursor.y) <= HANDLE_R) {
      return { hit: 'handle', handleIndex: i }
    }
  }
  // 边线本身也是把手：按住边线拖，只改这条边（跟 ATAS 一样不用先找中间那个小圆点）。
  for (let i = 0; i < pts.length; i++) {
    const gap = kind === 'highlight-y' ? Math.abs(cursor.y - pts[i].y) : Math.abs(cursor.x - pts[i].x)
    if (gap <= HIT_TOLERANCE) return { hit: 'handle', handleIndex: i }
  }
  const r = highlightRect(kind, pts, w, h)
  const tol = HIT_TOLERANCE
  return cursor.x >= r.x - tol && cursor.x <= r.x + r.w + tol && cursor.y >= r.y - tol && cursor.y <= r.y + r.h + tol
    ? { hit: 'body' }
    : null
}

/** 形状标记（点、菱形、方块）和文字签的命中：落点是把手，形状 / 外框里是本体。 */
export function markHit(d: Drawing, pts: Pt[], cursor: Pt, coords: Coords | null): HitResult | null {
  const c = pts[0]
  if (Math.hypot(c.x - cursor.x, c.y - cursor.y) <= HANDLE_R && !isTextMark(d.kind)) {
    return { hit: 'handle', handleIndex: 0 }
  }
  if (isTextMark(d.kind)) {
    if (Math.hypot(c.x - cursor.x, c.y - cursor.y) <= HIT_TOLERANCE) return { hit: 'handle', handleIndex: 0 }
    const { box } = textMarkLayout(markText(d, coords), c, d.style.fontSize ?? 12, markSide(d.kind))
    return cursor.x >= box.left &&
      cursor.x <= box.left + box.width &&
      cursor.y >= box.top &&
      cursor.y <= box.top + box.height
      ? { hit: 'body' }
      : null
  }
  return Math.abs(cursor.x - c.x) <= MARK_R + HIT_TOLERANCE && Math.abs(cursor.y - c.y) <= MARK_R + HIT_TOLERANCE
    ? { hit: 'body' }
    : null
}

export function isTextMark(kind: Drawing['kind']): boolean {
  return kind === 'marker-label' || kind === 'marker-price-right' || kind === 'marker-price-left'
}
