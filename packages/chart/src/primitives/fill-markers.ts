// SPDX-License-Identifier: AGPL-3.0-only
import type { FillMarker } from '../model/types'
import { scaleFont, withAlpha } from '../render/canvas'
import type { ChartPrimitive, PrimitiveHost, PrimitiveScope } from './primitive'

// 内置可画层：成交箭头（照 TradingView 回放交易图上的成交标记：买入向上的箭头在成交价下方、卖出向下的箭头在成交价上方，
// 旁边写数量与成交价）。宿主经 chart.setFillMarkers 给整份标记；时间落在哪根 K 线里（该根开盘时间 ≤ 成交时间的最后一根）就画在哪根，
// 在可见范围之外的不画。同一根里同一侧的几笔，文字一笔一行往外叠，不盖在一起。颜色取图的涨跌色（买用涨色、卖用跌色）。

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

export function fillMarkersPrimitive() {
  let markers: FillMarker[] = []
  let host: PrimitiveHost | null = null
  const primitive: ChartPrimitive = {
    draw(scope) {
      if (markers.length === 0 || scope.bars.length === 0) return
      const { ctx, dpr, options } = scope
      ctx.font = scaleFont(`${ARROW.weight} ${ARROW.font}px ${options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')}`, dpr)
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      /** 同一根同一侧已经画了几笔（文字往外叠）。 */
      const stacked = new Map<string, number>()
      for (const marker of markers) {
        const index = barOf(scope.bars, marker.time)
        if (index < scope.visible.from || index > scope.visible.to) continue
        const y = scope.y(marker.price)
        if (y < -40 || y > scope.height + 40) continue
        const buy = marker.side === 'buy'
        const color = buy ? options.colors.up : options.colors.down
        const key = `${index}:${marker.side}`
        const level = stacked.get(key) ?? 0
        stacked.set(key, level + 1)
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
        const text = marker.text
        if (!text) continue
        const textY = base + (buy ? 1 : -1) * (ARROW.line / 2 + level * ARROW.line) * dpr
        const width = ctx.measureText(text).width
        ctx.fillStyle = withAlpha(options.colors.background, 0.7)
        ctx.fillRect(x - width / 2 - 2 * dpr, textY - (ARROW.line / 2) * dpr, width + 4 * dpr, ARROW.line * dpr)
        ctx.fillStyle = color
        ctx.fillText(text, x, textY + dpr * 0.5)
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
    markers: (): FillMarker[] => markers.map((marker) => ({ ...marker })),
  }
}
