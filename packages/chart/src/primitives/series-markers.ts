// SPDX-License-Identifier: AGPL-3.0-only
import type { SeriesMarker } from '../model/types'
import { fontSize, scaleFont } from '../render/canvas'
import { drawTip } from './hover-tip'
import { arrowPrice, clearLabels, mergeArrows } from './marker-layout'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 内置可画层：序列标记（#1820，宿主经 chart.setSeriesMarkers 给整份）。
// 接口与位置语义照 TradingView Lightweight Charts 的 createSeriesMarkers（Apache-2.0，2026-11-15 读自其 API 文档：
// aboveBar / belowBar / inBar / atPriceTop / atPriceBottom / atPriceMiddle，arrowUp / arrowDown / circle / square，size 倍数，text 在形状外侧）。
// 实现自写，没有照搬其代码。具体尺寸（形状 8px × size、离高低点 4px、同一根同一边往外排、字写在形状外侧）是自定的目测可辨取值，
// 跟指标的形状标注（render/study-marks.ts）同一套数，两种标注并排时不会一大一小。
// 命中：标记的外框（形状连字）往外 3px，命中给 `mark:series:${id}`，光标变手指；悬停画一块说明牌（tooltip，没有就用 text）。
// 标记画在 normal 层（K 线、指标之上），说明牌画在 top 层；创建时挂在成交箭头之前，两者重叠处成交箭头（用户自己的真单）先命中。
// set() 把标记按时间排好（同一时间保持给的先后），画的时候二分出可见那一段再逐个排布，不为屏幕外的标记付代价。

export const SERIES_MARK_PREFIX = 'mark:series:'
const BASE = 8
const GAP = 4
const STACK_GAP = 2
const SLOP = 3

type Placed = {
  marker: SeriesMarker
  x: number
  count: number
  box: { left: number; top: number; right: number; bottom: number }
}

export type ArrowLayout = {
  arrowEdge(x: number, half: number, edge: number, out: number): number
  hasCompact(): boolean
}

function tipText(item: Placed) {
  const { marker, count } = item
  return count > 1 && marker.compact ? marker.compact(count) : (marker.tooltip ?? marker.text)
}

/** 开盘时间不晚于 time 的最后一根的序号；比第一根还早是 -1。 */
function barOf(bars: PrimitiveScope['bars'], time: number): number {
  let low = 0
  let high = bars.length - 1
  let found = -1
  while (low <= high) {
    const mid = (low + high) >> 1
    if (bars[mid].time <= time) {
      found = mid
      low = mid + 1
    } else high = mid - 1
  }
  return found
}

const clean = (markers: readonly SeriesMarker[]): SeriesMarker[] =>
  markers.filter((marker) => {
    if (!Number.isFinite(marker.time) || marker.id === '') return false
    const atPrice = marker.position.startsWith('atPrice')
    return !atPrice || (marker.price !== undefined && Number.isFinite(marker.price))
  })

/** 第一个时间不早于 time 的标记序号（markers 已按时间排好）。 */
function lowerBound(list: readonly SeriesMarker[], time: number): number {
  let low = 0
  let high = list.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (list[mid].time < time) low = mid + 1
    else high = mid
  }
  return low
}

const same = (a: SeriesMarker, b: SeriesMarker) =>
  a.id === b.id &&
  a.time === b.time &&
  a.position === b.position &&
  a.shape === b.shape &&
  a.color === b.color &&
  a.price === b.price &&
  a.size === b.size &&
  a.compact === b.compact &&
  a.hollow === b.hollow &&
  a.text === b.text &&
  a.tooltip === b.tooltip

export function seriesMarkersPrimitive() {
  let markers: SeriesMarker[] = []
  let placed: Placed[] = []
  let bars: PrimitiveScope['bars'] = []
  let hovered: string | null = null
  let host: PrimitiveHost | null = null
  let arrowMargin = 0

  function paint(scope: PrimitiveScope) {
    const { ctx, dpr, options } = scope
    placed = []
    if (markers.length === 0 || scope.bars.length === 0) return
    bars = scope.bars
    ctx.font = scaleFont(options.font, dpr)
    const size = fontSize(options.font)
    /** 同一根同一边已经排出去多远（CSS 像素）。 */
    const stacks = new Map<string, number>()
    // 可见那一段：开盘时间在「可见头一根的前一根」之后、「可见末根的后两根」之前的标记。
    const first = scope.bars[Math.min(scope.bars.length - 1, Math.max(0, scope.visible.from - 1))]
    const after = scope.bars[scope.visible.to + 2]
    const start = lowerBound(markers, first.time)
    const end = after === undefined ? markers.length : lowerBound(markers, after.time)
    let above: Placed | undefined
    let below: Placed | undefined
    for (let at = start; at < end; at++) {
      const marker = markers[at]
      const index = barOf(scope.bars, marker.time)
      if (index < 0 || index < scope.visible.from - 1 || index > scope.visible.to + 1) continue
      const bar = scope.bars[index]
      const length = BASE * (marker.size ?? 1)
      const half = length / 2
      const cx = scope.x(index)
      const previous = marker.position === 'aboveBar' ? above : marker.position === 'belowBar' ? below : undefined
      if (marker.compact && previous && mergeArrows(cx - previous.x, length)) {
        previous.count++
        continue
      }
      const side =
        marker.position === 'aboveBar' || marker.position === 'atPriceTop'
          ? -1
          : marker.position === 'belowBar' || marker.position === 'atPriceBottom'
            ? 1
            : 0
      const anchor =
        marker.position === 'aboveBar' || marker.position === 'belowBar'
          ? arrowPrice(scope, index, half, marker.position === 'belowBar')
          : marker.position === 'inBar'
            ? (bar.high + bar.low) / 2
            : (marker.price as number)
      // 叠放按「这一根、位置」分，atPrice 的再按价分：远离高低点的 atPrice 不被 aboveBar 的叠放推开。
      const key = `${index}:${marker.position}${marker.position.startsWith('atPrice') ? `:${marker.price}` : ''}`
      const used = stacks.get(key) ?? 0
      const edge = marker.compact ? clearLabels(scope, cx, half, scope.y(anchor), side, length + GAP) : scope.y(anchor)
      const base = edge + side * (side === 0 ? 0 : GAP + used)
      const cy = base + side * half
      const legend = scope.legend
      if (
        marker.compact &&
        legend &&
        cx + half >= legend.left &&
        cx - half <= legend.right &&
        cy + half >= legend.top &&
        cy - half <= legend.bottom
      )
        continue
      const r = half * dpr
      const x = cx * dpr
      const y = cy * dpr
      ctx.fillStyle = marker.color
      ctx.beginPath()
      switch (marker.shape) {
        case 'circle':
          ctx.arc(x, y, r, 0, Math.PI * 2)
          break
        case 'square':
          ctx.rect(x - r, y - r, r * 2, r * 2)
          break
        case 'arrowUp':
          // 箭头：上三角连一根短柱，整体高 length、尖朝上。
          ctx.moveTo(x, y - r)
          ctx.lineTo(x + r, y)
          ctx.lineTo(x + r / 2, y)
          ctx.lineTo(x + r / 2, y + r)
          ctx.lineTo(x - r / 2, y + r)
          ctx.lineTo(x - r / 2, y)
          ctx.lineTo(x - r, y)
          break
        case 'arrowDown':
          ctx.moveTo(x, y + r)
          ctx.lineTo(x + r, y)
          ctx.lineTo(x + r / 2, y)
          ctx.lineTo(x + r / 2, y - r)
          ctx.lineTo(x - r / 2, y - r)
          ctx.lineTo(x - r / 2, y)
          ctx.lineTo(x - r, y)
          break
      }
      ctx.closePath()
      if (marker.hollow) {
        ctx.strokeStyle = marker.color
        ctx.lineWidth = Math.max(1, Math.round(dpr * 1.5))
        ctx.lineJoin = 'round'
        ctx.stroke()
      } else ctx.fill()
      const box = { left: cx - half, right: cx + half, top: cy - half, bottom: cy + half }
      let extent = length
      if (marker.text) {
        const away = side === 0 ? 1 : side
        const textY = cy + away * (half + 2 + size / 2)
        ctx.fillStyle = marker.color
        ctx.textAlign = 'center'
        ctx.textBaseline = 'middle'
        ctx.fillText(marker.text, x, textY * dpr)
        const reach = ctx.measureText(marker.text).width / dpr / 2
        box.left = Math.min(box.left, cx - reach)
        box.right = Math.max(box.right, cx + reach)
        box.top = Math.min(box.top, textY - size / 2)
        box.bottom = Math.max(box.bottom, textY + size / 2)
        extent += 2 + size
      }
      if (side !== 0) stacks.set(key, used + extent + STACK_GAP)
      const item = { marker, x: cx, count: 1, box }
      placed.push(item)
      if (marker.compact && marker.position === 'aboveBar') above = item
      if (marker.compact && marker.position === 'belowBar') below = item
    }
  }

  const primitive: ChartPrimitive = {
    draw: paint,
    autoscaleMargins() {
      return arrowMargin ? { above: arrowMargin, below: arrowMargin } : null
    },
    hitTest(x, y) {
      for (let k = placed.length - 1; k >= 0; k--) {
        const { box, marker } = placed[k]
        if (x >= box.left - SLOP && x <= box.right + SLOP && y >= box.top - SLOP && y <= box.bottom + SLOP)
          return { id: `${SERIES_MARK_PREFIX}${marker.id}`, cursor: 'pointer' }
      }
      return null
    },
    describeHit(id) {
      if (!id.startsWith(SERIES_MARK_PREFIX)) return null
      const marker = markers.find((one) => `${SERIES_MARK_PREFIX}${one.id}` === id)
      if (!marker) return null
      const index = barOf(bars, marker.time)
      const bar = index >= 0 ? bars[index] : null
      // 挂告警的价：atPrice 的是它自己的价，别的是它指着的那根的高点、低点或中点。
      const value =
        marker.price ??
        (bar === null
          ? null
          : marker.position === 'aboveBar'
            ? bar.high
            : marker.position === 'belowBar'
              ? bar.low
              : (bar.high + bar.low) / 2)
      const item = placed.find((one) => one.marker === marker)
      return {
        tooltip: (item ? tipText(item) : (marker.tooltip ?? marker.text)) ?? null,
        value,
        time: bar?.time ?? null,
      }
    },
    hoverChanged(id) {
      const next = id?.startsWith(SERIES_MARK_PREFIX) ? id : null
      if (next === hovered) return
      hovered = next
      host?.requestUpdate()
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  /** 悬停说明牌：画在 top 层，不被别的可画层盖住。 */
  const tip: ChartPrimitive = {
    layer: 'top',
    draw(scope) {
      const item =
        hovered === null ? undefined : placed.find((one) => `${SERIES_MARK_PREFIX}${one.marker.id}` === hovered)
      const text = item && tipText(item)
      if (item && text) drawTip(scope, item.box, text, !!item.marker.compact)
    },
  }
  return {
    primitive,
    tip,
    /** 账户成交后画，只避让本帧实际画出的同侧箭头。 */
    arrowEdge(x: number, half: number, edge: number, out: number) {
      for (const { marker, box } of placed) {
        if (!marker.compact || box.right < x - half || box.left > x + half) continue
        if (out > 0 && marker.position === 'belowBar') edge = Math.max(edge, box.bottom)
        if (out < 0 && marker.position === 'aboveBar') edge = Math.min(edge, box.top)
      }
      return edge
    },
    hasCompact: () => arrowMargin > 0,
    /** 整份替换；内容没变就不重画。 */
    set(next: readonly SeriesMarker[]) {
      const cleaned = clean(next)
      const sorted = cleaned.sort((a, b) => a.time - b.time)
      if (sorted.length === markers.length && sorted.every((item, k) => same(item, markers[k]))) return
      // 按时间排好（稳定排序：同一时间保持给的先后）。
      markers = sorted
      // 影线外再留出极值标注的半高和箭头的描边。
      arrowMargin = 0
      for (const marker of markers) {
        if (marker.compact) arrowMargin = Math.max(arrowMargin, BASE * (marker.size ?? 1) + GAP + 12)
      }
      host?.requestUpdate()
    },
    markers: (): SeriesMarker[] => markers.map((marker) => ({ ...marker })),
  }
}
