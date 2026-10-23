// SPDX-License-Identifier: AGPL-3.0-only
import type { FillMarker, TradeLink } from '../model/types'
import { scaleFont, withAlpha } from '../render/canvas'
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

const ARROW = { half: 7, height: 11, gap: 4, line: 14, font: 12, weight: 600 }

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

export function fillMarkersPrimitive(obstacles: (scope: PrimitiveScope) => readonly Obstacle[] = () => []) {
  let markers: FillMarker[] = []
  let links: TradeLink[] = []
  let host: PrimitiveHost | null = null
  const primitive: ChartPrimitive = {
    draw(scope) {
      if ((markers.length === 0 && links.length === 0) || scope.bars.length === 0) return
      const { ctx, dpr, options } = scope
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
      if (markers.length === 0) return
      ctx.font = scaleFont(`${ARROW.weight} ${ARROW.font}px ${options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, dpr)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      /** 同一根同一侧已占到的外缘 y（设备像素；下一笔从它外面起画：箭头连文字一层一层往外叠）。 */
      const stacked = new Map<string, number>()
      const blocks = obstacles(scope)
      for (const marker of markers) {
        const index = barOf(scope.bars, marker.time)
        if (index < scope.visible.from || index > scope.visible.to) continue
        const bar = scope.bars[index]
        const buy = marker.side === 'buy'
        // 往外的方向（设备像素里 y 的正负）：买在最低价那一头、卖在最高价那一头（价格轴反过来时也对）
        const toLow = scope.y(bar.low) >= scope.y(bar.high) ? 1 : -1
        const out = buy ? toLow : -toLow
        const edge = (buy ? scope.y(bar.low) : scope.y(bar.high)) * dpr
        if (edge < -40 || edge > (scope.height + 40) * dpr) continue
        const color = buy ? options.colors.fillBuy : options.colors.fillSell
        const key = `${index}:${marker.side}`
        const x = scope.column(index)
        // 箭头尖朝着 K 线，身子在外侧，离影线留 gap 像素；同侧上一笔的外缘之外再起
        const start = stacked.get(key) ?? edge
        const tip = start + out * ARROW.gap * dpr
        const base = tip + out * ARROW.height * dpr
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(x, tip)
        ctx.lineTo(x - ARROW.half * dpr, base)
        ctx.lineTo(x + ARROW.half * dpr, base)
        ctx.closePath()
        ctx.fill()
        stacked.set(key, base)
        if (!marker.text) continue
        const half = (ARROW.line / 2) * dpr
        let textY = base + out * (half + dpr)
        const width = ctx.measureText(marker.text).width
        // 文字不出窗格：贴着右边缘时往左挪
        const margin = 2 * dpr
        const center = Math.max(width / 2 + margin, Math.min(scope.width * dpr - width / 2 - margin, x))
        const box = { left: center - width / 2 - 2 * dpr, right: center + width / 2 + 2 * dpr }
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
          textY = out > 0 ? hit.bottom * dpr + half + dpr : hit.top * dpr - half - dpr
        }
        stacked.set(key, textY + out * half)
        ctx.fillStyle = withAlpha(options.colors.background, 0.7)
        ctx.fillRect(box.left, textY - half, box.right - box.left, ARROW.line * dpr)
        ctx.fillStyle = color
        ctx.fillText(marker.text, center, textY + dpr * 0.5)
      }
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
    /** 整份替换；内容没变就不重画（回放里每个动静都会来）。 */
    set(next: readonly FillMarker[]) {
      const cleaned = clean(next)
      if (
        cleaned.length === markers.length &&
        cleaned.every((item, k) => {
          const old = markers[k]
          return (
            item.id === old.id &&
            item.time === old.time &&
            item.price === old.price &&
            item.side === old.side &&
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
            item.profit === old.profit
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
