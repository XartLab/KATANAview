// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, MarkInfo } from '../model/types'
import { fontSize, scaleFont } from '../render/canvas'
import type { MarkBadge } from '../studies/types'
import { drawTip } from './hover-tip'
import { maximaBoxes } from './maxima-labels'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope, StudyBadge } from './primitive'

// 内置可画层：K 线徽标（StudyMarks.badges，第一个用它的是涨跌停标记 limit-board，#2842）。
// 参照 tick-stock-panel（MIT，提交 ee36b0f，frontend/src/components/EChartsCandlestick.tsx:246-420、1080-1135，2026-12-15 读）：
// 它在 K 线上用 markPoint 写「板 / 炸 / 跌」，可见根数超过一个定数就整体退成小圆点。这里按我们的画法重写，没有拷代码，改了三处：
// 1. 退化按像素与先后逐枚判，不按可见根数一刀切：rank 大的先占位，文字框横向不跟同一边已占的文字框相交（留 LABEL_GAP）才写字，
//    否则退成点；连板时最高的那一板写字、前面几板是点，宽松时全写字。
// 2. 不压 K 线：文字框比柱宽时会横跨邻根，竖向就贴在它横跨的那几根里最高的高点（或最低的低点）之外，邻根带点的再让出点的位置；
//    这时从框的内沿画一根一像素的引线连回自己那根，看得出标的是哪一根（被顶出 MAX_STEM 个框高以外就退成点）；
//    也不压现价线（压到就整个挪到线外）、图例、极值标注、指标的形状标注与窗格边（挪不开就退成点）。
// 3. 颜色由指标给（跟图的涨跌色设置走），这里只取图的底色当实底标签的字色、描边标签的底色，不写死颜色。
// 悬停：文字框或点往外 SLOP 都算命中，光标变手指，在 top 层画说明牌（指标给的几行：判定价、第几板）；命中 id 是
// `mark:badge:${指标 id}:${徽标 id}`。尺寸（离高低点 4px、点 6px、内边距 4px）跟序列标记、指标形状标注同一套目测取值。

export const BADGE_PREFIX = 'mark:badge:'
/** 离 K 线高低点的距离（CSS 像素），同 series-markers.ts 的 GAP。 */
const GAP = 4
/** 退成点时的直径；柱距更窄时缩到柱距减 1，最小 3（再小看不见）。 */
const DOT = 6
const DOT_MIN = 3
/** 文字框左右内边距、上下比字高多出的量。 */
const PAD_X = 4
const PAD_Y = 3
/** 同一边两个文字框横向至少隔开的像素。 */
const LABEL_GAP = 3
/** 文字框离现价线的距离。 */
const LINE_CLEAR = 2
const SLOP = 3
/** 引线末端离 K 线高低点的距离：比 GAP 小一点，引线看得出指向哪根，又不碰影线。 */
const STEM_GAP = 2
/**
 * 引线最长几个框高：密的时候一枚字框会被横跨的高邻根顶得很远，引线一长就看不出连的是哪根、还在图上拉出一道竖线，这时退成点。
 * 3 是 2026-12-15 在模拟 ST 股缩到约 4 像素一根时看图定的（2 个框高以内的都还看得清）。
 */
const MAX_STEM = 3

type Box = { left: number; top: number; right: number; bottom: number }
/** stem：文字框离开自己那根（让给更高的邻根）时，从框的内沿连回自己那根高点 / 低点外 STEM_GAP 处的 y；贴着时是 null。 */
type Placed = { item: StudyBadge; box: Box; dot: boolean; stem: number | null }

const overlaps = (a: Box, b: Box) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const keyOf = ({ owner, badge }: StudyBadge) => `${BADGE_PREFIX}${owner}:${badge.id}`

/**
 * 排布（纯计算，给测试用）：返回每枚徽标的框与是否退成点。width(text) 量字宽（CSS 像素）。
 * 现价线 lastY 是 null 时不躲。
 */
export function layoutBadges(
  scope: Pick<PrimitiveScope, 'bars' | 'x' | 'y' | 'height' | 'width' | 'barSpacing' | 'legend' | 'logicalAt'> & {
    shapes: readonly Box[]
    lastY: number | null
    fontSize: number
  },
  items: readonly StudyBadge[],
  width: (text: string) => number,
): Placed[] {
  const { bars } = scope
  const dot = Math.max(DOT_MIN, Math.min(DOT, scope.barSpacing - 1))
  const height = scope.fontSize + PAD_Y * 2
  const order = [...items].sort((a, b) => b.badge.rank - a.badge.rank || a.badge.index - b.badge.index)
  // 第一步：谁写字。同一边按 rank 先占横向的位置。
  const spans: Record<'above' | 'below', { left: number; right: number }[]> = { above: [], below: [] }
  const label = new Map<StudyBadge, { left: number; right: number }>()
  for (const item of order) {
    const { badge } = item
    if (!bars[badge.index]) continue
    const cx = scope.x(badge.index)
    const half = width(badge.text.text) / 2 + PAD_X
    const span = { left: cx - half, right: cx + half }
    const taken = spans[badge.position]
    if (taken.some((one) => span.left < one.right + LABEL_GAP && one.left < span.right + LABEL_GAP)) continue
    taken.push(span)
    label.set(item, span)
  }
  // 哪几根在这一边有点（文字框横跨它们时要让出点的位置）。
  const dotted = { above: new Set<number>(), below: new Set<number>() }
  for (const item of items) if (!label.has(item)) dotted[item.badge.position].add(item.badge.index)
  const outward = (position: MarkBadge['position']) => (position === 'above' ? -1 : 1)
  /**
   * 第 index 根在这一边的外沿（CSS 像素 y）：above 取这根在屏幕上的上沿、below 取下沿。
   * 按屏幕取而不是按高低价取：价格轴反转（PriceScale.yOf 的 inverted）时高点在下，按高点取会把徽标放进 K 线里（#2845 Codex 评审）。
   * 反转时涨停徽标仍在屏幕上方、贴着这根的低点之上，不压实体与影线。
   */
  const edge = (index: number, position: MarkBadge['position']) => {
    const a = scope.y(bars[index].high)
    const b = scope.y(bars[index].low)
    return position === 'above' ? Math.min(a, b) : Math.max(a, b)
  }
  const dotBox = (badge: MarkBadge): Box => {
    const cx = scope.x(badge.index)
    const inner = edge(badge.index, badge.position) + outward(badge.position) * GAP
    const outer = inner + outward(badge.position) * dot
    return { left: cx - dot / 2, right: cx + dot / 2, top: Math.min(inner, outer), bottom: Math.max(inner, outer) }
  }
  const placed: Placed[] = []
  const labels: Box[] = []
  for (const item of order) {
    const { badge } = item
    if (!bars[badge.index]) continue
    const span = label.get(item)
    if (span) {
      // 横跨的几根里最靠外的那个高点 / 低点（带点的根再加上点）。
      const first = Math.max(0, Math.floor(scope.logicalAt(span.left) + 0.5))
      const last = Math.min(bars.length - 1, Math.ceil(scope.logicalAt(span.right) - 0.5))
      const dir = outward(badge.position)
      let inner = edge(badge.index, badge.position) + dir * GAP
      for (let k = first; k <= last; k++) {
        const extra = dotted[badge.position].has(k) ? GAP + dot : 0
        const at = edge(k, badge.position) + dir * (GAP + extra)
        inner = dir < 0 ? Math.min(inner, at) : Math.max(inner, at)
      }
      let box: Box =
        dir < 0
          ? { left: span.left, right: span.right, top: inner - height, bottom: inner }
          : { left: span.left, right: span.right, top: inner, bottom: inner + height }
      // 压到现价线就挪到线外（顺着往外的方向）。
      if (scope.lastY !== null && box.top - LINE_CLEAR < scope.lastY && scope.lastY < box.bottom + LINE_CLEAR)
        box =
          dir < 0
            ? { ...box, bottom: scope.lastY - LINE_CLEAR, top: scope.lastY - LINE_CLEAR - height }
            : { ...box, top: scope.lastY + LINE_CLEAR, bottom: scope.lastY + LINE_CLEAR + height }
      const legend = scope.legend
      const own = edge(badge.index, badge.position) + dir * STEM_GAP
      const near = dir < 0 ? box.bottom : box.top
      const blocked =
        Math.abs(near - own) > MAX_STEM * height ||
        box.top < 0 ||
        box.bottom > scope.height ||
        (legend !== null && overlaps(box, legend)) ||
        scope.shapes.some((shape) => overlaps(box, shape)) ||
        labels.some((other) => overlaps(box, other))
      if (!blocked) {
        labels.push(box)
        placed.push({ item, box, dot: false, stem: Math.abs(near - own) > GAP ? own : null })
        continue
      }
    }
    placed.push({ item, box: dotBox(badge), dot: true, stem: null })
  }
  return placed
}

export function barBadgesPrimitives(): ChartPrimitive[] {
  let placed: Placed[] = []
  let bars: readonly Bar[] = []
  let hovered: string | null = null
  let host: PrimitiveHost | null = null
  const find = (id: string) => placed.find((one) => keyOf(one.item) === id)

  function paint(scope: PrimitiveScope) {
    const items = scope.studyBadges()
    bars = scope.bars
    placed = []
    if (items.length === 0 || bars.length === 0) return
    const { ctx, dpr, options } = scope
    ctx.font = scaleFont(options.font, dpr)
    const size = fontSize(options.font)
    const lastBar = bars.at(-1)!
    const lastY = options.lastPrice.line ? scope.y(lastBar.close) : null
    // 躲开指标的形状标注与极值标注（最高最低价的框与引线）。
    const shapes = [...scope.studyShapes().map((shape) => shape.box), ...maximaBoxes(scope)]
    // 量字之前已设好字体；studyShapes 量字时自己存取了画布状态。
    ctx.font = scaleFont(options.font, dpr)
    placed = layoutBadges(
      { ...scope, shapes, lastY, fontSize: size },
      items,
      (text) => ctx.measureText(text).width / dpr,
    )
    const background = options.colors.background
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = Math.max(1, Math.round(dpr))
    for (const { item, box, dot, stem } of placed) {
      const { badge } = item
      const solid = badge.style === 'solid'
      if (stem !== null) {
        // 引线：一像素宽、徽标的颜色，从框的内沿竖着连回自己那根，对齐影线那一列。
        const x = scope.column(badge.index)
        const from = badge.position === 'above' ? box.bottom : box.top
        ctx.strokeStyle = badge.color
        ctx.beginPath()
        ctx.moveTo(x, Math.round(from * dpr))
        ctx.lineTo(x, Math.round(stem * dpr))
        ctx.stroke()
      }
      ctx.fillStyle = solid ? badge.color : background
      ctx.strokeStyle = badge.color
      ctx.beginPath()
      if (dot) {
        const r = ((box.right - box.left) / 2) * dpr
        ctx.arc(
          ((box.left + box.right) / 2) * dpr,
          ((box.top + box.bottom) / 2) * dpr,
          solid ? r : r - ctx.lineWidth / 2,
          0,
          Math.PI * 2,
        )
        ctx.fill()
        if (!solid) ctx.stroke()
        continue
      }
      const half = ctx.lineWidth / 2
      ctx.roundRect(
        Math.round(box.left * dpr) + half,
        Math.round(box.top * dpr) + half,
        Math.round((box.right - box.left) * dpr) - ctx.lineWidth,
        Math.round((box.bottom - box.top) * dpr) - ctx.lineWidth,
        2 * dpr,
      )
      ctx.fill()
      if (!solid) ctx.stroke()
      ctx.fillStyle = solid ? background : badge.color
      ctx.fillText(badge.text.text, ((box.left + box.right) / 2) * dpr, ((box.top + box.bottom) / 2) * dpr)
    }
  }

  const tipOf = (badge: MarkBadge) => (badge.tooltip ?? [badge.text]).map((line) => line.text).join('\n')

  const primitive: ChartPrimitive = {
    draw: paint,
    hitTest(x, y) {
      for (let k = placed.length - 1; k >= 0; k--) {
        const { box, item } = placed[k]
        if (x >= box.left - SLOP && x <= box.right + SLOP && y >= box.top - SLOP && y <= box.bottom + SLOP)
          return { id: keyOf(item), cursor: 'pointer' }
      }
      return null
    },
    describeHit(id): MarkInfo | null {
      if (!id.startsWith(BADGE_PREFIX)) return null
      const one = find(id)
      if (!one) return null
      const { badge } = one.item
      return { tooltip: tipOf(badge), value: badge.value ?? null, time: bars[badge.index]?.time ?? null }
    },
    hoverChanged(id) {
      const next = id?.startsWith(BADGE_PREFIX) ? id : null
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
      const one = hovered === null ? undefined : find(hovered)
      if (one) drawTip(scope, one.box, tipOf(one.item.badge))
    },
  }
  return [primitive, tip]
}
