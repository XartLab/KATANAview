// SPDX-License-Identifier: AGPL-3.0-only
import type { FillMarker } from '../model/types'
import { scaleFont, withAlpha } from '../render/canvas'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 内置可画层：成交箭头（照 TradingView 回放交易图上的成交标记：买入向上的箭头在成交价下方、卖出向下的箭头在成交价上方，
// 旁边写数量与成交价）。宿主经 chart.setFillMarkers 给整份标记；时间落在哪根 K 线里（该根开盘时间 ≤ 成交时间的最后一根）就画在哪根，
// 在可见范围之外的不画。文字不出窗格，也躲开价格线的标签条（持仓线的标签条靠右，成交在最新几根时文字正好落在它下面）：
// 买的文字在箭头下面，碰到标签条就挪到标签条下面；卖的在上面，就挪到标签条上面。同一根里同一侧的几笔，文字一笔一行往外叠，不盖在一起。颜色取图的成交色 colors.fillBuy / fillSell（照 TradingView 的 Executions：买蓝、卖红，2026-10-23 读自 docs/parity/tradingview.md 设置第 47 行；与涨跌色脱钩，不随红涨绿涨的习惯翻）。

const ARROW = { half: 5, height: 8, gap: 2, line: 13, font: 11, weight: 600 }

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

export function fillMarkersPrimitive(obstacles: (scope: PrimitiveScope) => readonly Obstacle[] = () => []) {
  let markers: FillMarker[] = []
  let host: PrimitiveHost | null = null
  const primitive: ChartPrimitive = {
    draw(scope) {
      if (markers.length === 0 || scope.bars.length === 0) return
      const { ctx, dpr, options } = scope
      ctx.font = scaleFont(`${ARROW.weight} ${ARROW.font}px ${options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, dpr)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      /** 同一根同一侧上一笔文字的中心 y（下一笔接着它往外叠；躲开标签条挪过的，下一笔从挪后的位置起叠）。 */
      const stacked = new Map<string, number>()
      const blocks = obstacles(scope)
      for (const marker of markers) {
        const index = barOf(scope.bars, marker.time)
        if (index < scope.visible.from || index > scope.visible.to) continue
        const y = scope.y(marker.price)
        if (y < -40 || y > scope.height + 40) continue
        const buy = marker.side === 'buy'
        const color = buy ? options.colors.fillBuy : options.colors.fillSell
        const key = `${index}:${marker.side}`
        const x = scope.column(index)
        // 箭头尖在成交价上；买的尖朝上、身子在下面，卖的尖朝下、身子在上面。
        const tip = y * dpr + (buy ? ARROW.gap : -ARROW.gap) * dpr
        const base = tip + (buy ? ARROW.height : -ARROW.height) * dpr
        ctx.fillStyle = color
        ctx.beginPath()
        ctx.moveTo(x, tip)
        ctx.lineTo(x - ARROW.half * dpr, base)
        ctx.lineTo(x + ARROW.half * dpr, base)
        ctx.closePath()
        ctx.fill()
        // 给了 qty 的，价写成价格轴上同一个数的写法（图上不出现两种写法）
        const text = marker.qty === undefined ? marker.text : `${marker.qty} @ ${scope.format(marker.price)}`
        if (!text) continue
        const half = (ARROW.line / 2) * dpr
        const lastY = stacked.get(key)
        let textY =
          lastY === undefined
            ? base + (buy ? 1 : -1) * (ARROW.line / 2) * dpr
            : lastY + (buy ? 1 : -1) * ARROW.line * dpr
        const width = ctx.measureText(text).width
        // 文字不出窗格：贴着右边缘时往左挪
        const edge = 2 * dpr
        const center = Math.max(width / 2 + edge, Math.min(scope.width * dpr - width / 2 - edge, x))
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
          textY = buy ? hit.bottom * dpr + half + dpr : hit.top * dpr - half - dpr
        }
        stacked.set(key, textY)
        ctx.fillStyle = withAlpha(options.colors.background, 0.7)
        ctx.fillRect(box.left, textY - half, box.right - box.left, ARROW.line * dpr)
        ctx.fillStyle = color
        ctx.fillText(text, center, textY + dpr * 0.5)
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
            item.text === old.text &&
            item.qty === old.qty
          )
        })
      )
        return
      markers = cleaned
      host?.requestUpdate()
    },
    markers: (): FillMarker[] => markers.map((marker) => ({ ...marker })),
  }
}
