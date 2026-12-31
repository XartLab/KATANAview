// SPDX-License-Identifier: AGPL-3.0-only
import type { FillMarker, TradeLink } from '../model/types'
import { scaleFont, withAlpha } from '../render/canvas'
import { drawLabelBar } from './price-line'
import { drawTip } from './hover-tip'
import { arrowPrice, clearLabels, mergeArrows } from './marker-layout'
import type { ArrowLayout } from './series-markers'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 内置可画层：成交箭头与一笔交易的连线。
// 出处：TradingView 帮助中心「Strategy Tester」页（https://cn.tradingview.com/support/solutions/43000764138，2026-10-23 读）没写
// 成交箭头、连线在图上怎么画；strategy 的 Trades on chart / Signal labels / Quantity 样式项的页面读不到，这几处的具体画法待核对。
// 下面的取法是目测可辨的自定：买入箭头在所在 K 线最低价下方、卖出箭头在最高价上方，留几像素空隙，不与 K 线重叠（箭头比先前大一圈）；
// 文字在箭头外侧；同一根同一侧的几笔，箭头连文字一笔一层往外叠。宿主经 chart.setFillMarkers 给整份标记；时间落在哪根 K 线里
// （该根开盘时间 ≤ 成交时间的最后一根）就画在哪根，在可见范围之外的不画。文字不出窗格，也躲开价格线的标签条（持仓线的标签条靠右，
// 成交在最新几根时文字正好落在它下面）：买的文字挪到标签条下面，卖的挪到上面。颜色取图的成交色 colors.fillBuy / fillSell
// （照 TradingView 的 Executions：买蓝、卖红，2026-10-23 读自 docs/parity/tradingview.md 设置第 47 行；与涨跌色脱钩，不随红涨绿涨的习惯翻）。
// 连线（chart.setTradeLinks）：进场价到出场价一条虚线，赚了涨色 colors.up、亏了跌色 colors.down（连线颜色取值待核对 TradingView），画在箭头之下。
// 聚焦的一笔（link.focus）：进出场之间一个淡色矩形、出场处一块盈亏标签条（复用价格线的标签条画法）。用户 2026-10-23 的要求，参照 OpenMarket
// 图上交易用「线 + 标签条」、标签写数量与盈亏的表达（只参照样子，不抄代码）；矩形的透明度、标签条放在出场点外侧的位置是自定。

/** 成交箭头在命中测试里的 id 前缀：单击 / 双击事件的 hovered 以它开头，后面是 FillMarker.id。 */
export const FILL_MARKER_HIT = 'fill:'

const ARROW = { half: 7, height: 11, gap: 4, line: 14, textGap: 1, font: 12, weight: 600 }

// #719 约定超过三笔走聚合。这里仅限制自动留白，逐笔绘制和命中照旧。
const MAX_RESERVED_ROWS = 3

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

const clean = (markers: readonly FillMarker[]): FillMarker[] =>
  markers.filter((marker) => Number.isFinite(marker.time) && Number.isFinite(marker.price) && marker.price > 0)

export type Obstacle = { left: number; right: number; top: number; bottom: number }

const cleanLinks = (links: readonly TradeLink[]): TradeLink[] =>
  links.filter(
    (link) =>
      Number.isFinite(link.fromTime) &&
      Number.isFinite(link.toTime) &&
      Number.isFinite(link.fromPrice) &&
      Number.isFinite(link.toPrice) &&
      link.fromPrice > 0 &&
      link.toPrice > 0,
  )

/** 聚焦那一笔的矩形（设备像素）：横向从进场所在柱到出场所在柱（两头各多半根柱宽，一根内开平也有宽度），纵向进场价到出场价；不在可见范围是 null。 */
function linkSpan(scope: PrimitiveScope, link: TradeLink) {
  const from = barOf(scope.bars, link.fromTime)
  const to = barOf(scope.bars, link.toTime)
  if (from < 0 || to < 0 || Math.max(from, to) < scope.visible.from || Math.min(from, to) > scope.visible.to)
    return null
  const half = (scope.barSpacing / 2) * scope.dpr
  const yFrom = scope.y(link.fromPrice) * scope.dpr
  const yTo = scope.y(link.toPrice) * scope.dpr
  return {
    left: scope.column(Math.min(from, to)) - half,
    right: scope.column(Math.max(from, to)) + half,
    top: Math.min(yFrom, yTo),
    bottom: Math.max(yFrom, yTo),
    exitX: scope.column(to) / scope.dpr,
    exitY: yTo / scope.dpr,
  }
}

/** 标签条离出场点的空隙与半高（CSS 像素）；标签条高 18。 */
const TAG_GAP = 8
const TAG_HALF = 9

type HitBox = Obstacle & { marker: FillMarker; merged?: string[]; count: number; x: number }

export function fillMarkersPrimitive(
  obstacles: (scope: PrimitiveScope) => readonly Obstacle[] = () => [],
  series?: ArrowLayout,
) {
  let markers: FillMarker[] = []
  let links: TradeLink[] = []
  let host: PrimitiveHost | null = null
  /** 上一帧画出来的箭头（连文字）的矩形，窗格内 CSS 像素，给 hitTest 用；命中测试读的是眼前这一帧，不另算一遍布局。 */
  let hitBoxes: HitBox[] = []
  let hovered: string | null = null
  const tip: ChartPrimitive = {
    layer: 'top',
    draw(scope) {
      if (!hovered) return
      const area = hitBoxes.find(({ marker }) => marker.id === hovered)
      if (!area) return
      const { marker, count } = area
      const text =
        count > 1 && marker.compact
          ? count === marker.count && marker.tooltip
            ? `${marker.compact(count)}\n${marker.tooltip}`
            : marker.compact(count)
          : marker.tooltip
      if (text) drawTip(scope, area, text, true)
    },
  }
  /** 聚焦那一笔的盈亏标签条，画在最上面：放在出场点右侧，出场箭头的另一侧（出场是买，箭头在下方，标签条在出场价上方；卖反过来），右边放不下翻到左侧。 */
  function drawFocusTags(scope: PrimitiveScope) {
    const { colors } = scope.options
    for (const link of links) {
      if (!link.focus) continue
      const span = linkSpan(scope, link)
      if (!span) continue
      const color = link.profit ? colors.up : colors.down
      // 出场的成交箭头：买在出场柱下方、卖在上方，文字跟着；标签条放到另一侧
      const y = span.exitY + (link.focus.exit === 'buy' ? -1 : 1) * (TAG_HALF + 3)
      const bar = { title: link.focus.title, body: link.focus.body, color, bodyColor: color }
      drawLabelBar(scope, bar, y, { x: span.exitX + TAG_GAP, side: 'right', flipTo: span.exitX - TAG_GAP })
    }
  }
  const primitive: ChartPrimitive = {
    // 参考 TradingView Lightweight Charts SeriesMarkersOptions.autoScale（2026-12-24 读）。
    // 用实际画法计算，不把不同 K 线的高度相加，也不把像素当成价格。
    autoscaleMargins(bars, from, to) {
      if (!markers.length) return null
      const reserved = series?.hasCompact() ? ARROW.height + ARROW.gap : 0
      const stacks = new Map<string, { count: number; height: number }>()
      let above = 0
      let below = 0
      for (const marker of markers) {
        const index = barOf(bars, marker.time)
        if (index < from || index > to) continue
        const key = `${index}:${marker.side}`
        // 最外一层到窗格边缘也留一个箭头间距。
        const stack = stacks.get(key) ?? { count: 0, height: ARROW.gap + reserved }
        if (stack.count >= MAX_RESERVED_ROWS) continue
        stack.count++
        stack.height += ARROW.gap + ARROW.height + (marker.text ? ARROW.line + ARROW.textGap : 0)
        stacks.set(key, stack)
        if (marker.side === 'buy') below = Math.max(below, stack.height)
        else above = Math.max(above, stack.height)
      }
      return stacks.size ? { above, below } : null
    },
    /** 最后画的在最上面，先从后往前找。 */
    hitTest(x, y) {
      for (let k = hitBoxes.length - 1; k >= 0; k--) {
        const area = hitBoxes[k]
        if (x >= area.left && x <= area.right && y >= area.top && y <= area.bottom)
          return { id: `${FILL_MARKER_HIT}${area.marker.id}`, cursor: 'pointer' }
      }
      return null
    },
    hoverChanged(id) {
      const next = id?.startsWith(FILL_MARKER_HIT) ? id.slice(FILL_MARKER_HIT.length) : null
      if (hovered === next) return
      hovered = next
      host?.requestUpdate()
    },
    draw(scope) {
      hitBoxes = []
      if ((markers.length === 0 && links.length === 0) || scope.bars.length === 0) return
      const { ctx, dpr, options } = scope
      // 聚焦那一笔的矩形先画（在虚线、箭头下面）
      for (const link of links) {
        if (!link.focus) continue
        const span = linkSpan(scope, link)
        if (!span) continue
        ctx.fillStyle = withAlpha(link.profit ? options.colors.up : options.colors.down, 0.14)
        ctx.fillRect(span.left, span.top, span.right - span.left, span.bottom - span.top)
      }
      // 连线先画（在箭头下面）
      if (links.length > 0) {
        ctx.save()
        ctx.lineWidth = 1.5 * dpr
        ctx.setLineDash([5 * dpr, 4 * dpr])
        for (const link of links) {
          const from = barOf(scope.bars, link.fromTime)
          const to = barOf(scope.bars, link.toTime)
          if (from < 0 || to < 0 || Math.max(from, to) < scope.visible.from || Math.min(from, to) > scope.visible.to)
            continue
          ctx.strokeStyle = link.profit ? options.colors.up : options.colors.down
          ctx.beginPath()
          ctx.moveTo(scope.column(from), scope.y(link.fromPrice) * dpr)
          ctx.lineTo(scope.column(to), scope.y(link.toPrice) * dpr)
          ctx.stroke()
        }
        ctx.restore()
      }
      if (markers.length === 0) {
        drawFocusTags(scope)
        return
      }
      ctx.font = scaleFont(`${ARROW.weight} ${ARROW.font}px ${options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, dpr)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      /** 同一根同一侧已占到的外缘 y（设备像素；下一笔从它外面起画：箭头连文字一层一层往外叠）。 */
      const stacked = new Map<string, number>()
      const blocks = obstacles(scope)
      // 按轴方向而非影线长度判断，开高低收相同的 K 线也能倒置。
      const toLow = scope.priceAt(0) < scope.priceAt(scope.height) ? -1 : 1
      let below: HitBox | undefined
      let above: HitBox | undefined
      for (const marker of markers) {
        const index = barOf(scope.bars, marker.time)
        if (index < 0 || index < scope.visible.from || index > scope.visible.to) continue
        const buy = marker.side === 'buy'
        // 往外的方向（设备像素里 y 的正负）：买在最低价那一头、卖在最高价那一头（价格轴反过来时也对）
        const out = buy ? toLow : -toLow
        const x = scope.column(index)
        const previous = buy ? below : above
        if (marker.compact && previous && mergeArrows((x - previous.x) / dpr, ARROW.half * 2)) {
          previous.merged ??= [previous.marker.id]
          previous.merged.push(marker.id)
          previous.count += marker.count ?? 1
          continue
        }
        const edge = scope.y(arrowPrice(scope, index, ARROW.half, buy)) * dpr
        if (edge < -40 || edge > (scope.height + 40) * dpr) continue
        const color = buy ? options.colors.fillBuy : options.colors.fillSell
        const key = `${index}:${marker.side}`
        // 箭头尖朝着 K 线，身子在外侧，离影线留 gap 像素；同侧上一笔的外缘之外再起
        const start = stacked.get(key) ?? (series ? series.arrowEdge(x / dpr, ARROW.half, edge / dpr, out) * dpr : edge)
        const tip =
          (clearLabels(scope, x / dpr, ARROW.half, start / dpr, out, ARROW.gap + ARROW.height) + out * ARROW.gap) * dpr
        const base = tip + out * ARROW.height * dpr
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(x, tip)
        ctx.lineTo(x - ARROW.half * dpr, base)
        ctx.lineTo(x + ARROW.half * dpr, base)
        ctx.closePath()
        ctx.fill()
        stacked.set(key, base)
        const area = {
          marker,
          count: marker.count ?? 1,
          x,
          left: x / dpr - ARROW.half,
          right: x / dpr + ARROW.half,
          top: Math.min(tip, base) / dpr,
          bottom: Math.max(tip, base) / dpr,
        }
        hitBoxes.push(area)
        if (marker.compact) {
          if (buy) below = area
          else above = area
        }
        if (!marker.text) continue
        const half = (ARROW.line / 2) * dpr
        const gap = ARROW.textGap * dpr
        let textY = base + out * (half + gap)
        const width = ctx.measureText(marker.text).width
        // 文字不出窗格：贴着右边缘时往左挪
        const margin = 2 * dpr
        const center = Math.max(width / 2 + margin, Math.min(scope.width * dpr - width / 2 - margin, x))
        const box = { left: center - width / 2 - 2 * dpr, right: center + width / 2 + 2 * dpr }
        if (marker.compact && previous && box.left < previous.right * dpr) continue
        // 躲标签条：一直挪到不碰任何一块（每次挪一整块，最多挪块数那么多次）
        for (let pass = 0; pass <= blocks.length; pass++) {
          const hit = blocks.find(
            (block) =>
              box.right > block.left * dpr &&
              box.left < block.right * dpr &&
              textY + half > block.top * dpr &&
              textY - half < block.bottom * dpr,
          )
          if (!hit) break
          textY = out > 0 ? hit.bottom * dpr + half + gap : hit.top * dpr - half - gap
        }
        stacked.set(key, textY + out * half)
        ctx.fillStyle = withAlpha(options.colors.background, 0.7)
        ctx.fillRect(box.left, textY - half, box.right - box.left, ARROW.line * dpr)
        ctx.fillStyle = color
        ctx.fillText(marker.text, center, textY + dpr * 0.5)
        area.left = Math.min(area.left, box.left / dpr)
        area.right = Math.max(area.right, box.right / dpr)
        area.top = Math.min(area.top, (textY - half) / dpr)
        area.bottom = Math.max(area.bottom, (textY + half) / dpr)
      }
      drawFocusTags(scope)
    },
    attached(next) {
      host = next
    },
    detached() {
      host = null
    },
  }
  return {
    primitive,
    tip,
    // 只认屏幕上实际合并的箭头。缩放后邻柱也可能合并，反向查时间段会认错单。
    ids(id: string): readonly string[] {
      const area = hitBoxes.find((box) => box.marker.id === id)
      return area ? (area.merged?.slice() ?? [id]) : []
    },
    /** 整份替换；内容没变就不重画（回放里每个动静都会来）。 */
    set(next: readonly FillMarker[]) {
      const cleaned = clean(next).sort((a, b) => a.time - b.time)
      if (
        cleaned.length === markers.length &&
        cleaned.every((item, k) => {
          const old = markers[k]
          return (
            item.id === old.id &&
            item.time === old.time &&
            item.price === old.price &&
            item.side === old.side &&
            item.tooltip === old.tooltip &&
            item.count === old.count &&
            item.compact === old.compact &&
            item.text === old.text
          )
        })
      )
        return
      markers = cleaned
      host?.requestUpdate()
    },
    /** 连线整份替换；内容没变不重画。 */
    setLinks(next: readonly TradeLink[]) {
      const cleaned = cleanLinks(next)
      if (
        cleaned.length === links.length &&
        cleaned.every((item, k) => {
          const old = links[k]
          return (
            item.id === old.id &&
            item.fromTime === old.fromTime &&
            item.fromPrice === old.fromPrice &&
            item.toTime === old.toTime &&
            item.toPrice === old.toPrice &&
            item.profit === old.profit &&
            item.focus?.title === old.focus?.title &&
            item.focus?.exit === old.focus?.exit &&
            item.focus?.body === old.focus?.body
          )
        })
      )
        return
      links = cleaned
      host?.requestUpdate()
    },
    markers: (): FillMarker[] => markers.map((marker) => ({ ...marker })),
  }
}
