// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, ChartPrimitive, PrimitiveHost } from '@katanaview/chart'

// 回放的蓝色竖线与剪刀（#251，照 TradingView 的 Bar Replay，2026-10-11 读自帮助中心 support/solutions/43000712747）：
// 选起点时鼠标带一条蓝色竖线和剪刀，点哪根 K 线就从哪里开始；回放开着时，起点那一根上有一条线（全部图表时每张图都有）。
// 线画在上层画布（跟十字线一起重画）；剪刀是鼠标指针，用命中测试把整个绘图区的指针换成它。

/** 剪刀指针（线条图标，热点在两片刀口交会处附近）；图片拿不到时退回十字。 */
export function scissorsCursor(color: string): string {
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" ` +
    `stroke="${color.replace(/[&<>"#]/g, (char) => `&#${char.charCodeAt(0)};`)}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">` +
    `<circle cx="6" cy="6" r="3"/><path d="M8.12 8.12 12 12"/><path d="M20 4 8.12 15.88"/>` +
    `<circle cx="6" cy="18" r="3"/><path d="M14.8 14.8 20 20"/></svg>`
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") 12 12, crosshair`
}

/** 第一根开盘时间 ≥ time 的序号；都比 time 早时是 -1。 */
function indexFrom(bars: readonly Bar[], time: number): number {
  let low = 0
  let high = bars.length
  while (low < high) {
    const mid = (low + high) >> 1
    if (bars[mid].time < time) low = mid + 1
    else high = mid
  }
  return low < bars.length ? low : -1
}

export type ReplayLine = ChartPrimitive & {
  /** 选起点时跟着鼠标的那一根（null 是鼠标不在图上）。 */
  hover(index: number | null): void
  /** 起点（回放开着时画线的那一根的开盘时间，null 不画）；picking 为真时线跟着鼠标，不画起点。 */
  set(state: { start: number | null; picking: boolean }): void
}

export function replayLine(color: () => string, cursor: () => string): ReplayLine {
  let host: PrimitiveHost | null = null
  let start: number | null = null
  let picking = false
  let hovered: number | null = null
  return {
    layer: 'top',
    attached: (next) => {
      host = next
    },
    detached: () => {
      host = null
    },
    hover(index) {
      if (hovered === index) return
      hovered = index
      host?.requestUpdate()
    },
    set(state) {
      start = state.start
      picking = state.picking
      host?.requestUpdate()
    },
    // 选起点时整个绘图区的指针是剪刀；不拦拖动（没给 drag，图照样能平移）。
    hitTest: () => (picking ? { id: 'replay-pick', cursor: cursor() } : null),
    draw({ ctx, dpr, bars, height, column }) {
      const index = picking ? (hovered ?? -1) : start === null ? -1 : indexFrom(bars, start)
      if (index < 0 || index >= bars.length) return
      // 起点在已载入的柱之前（往左没补到）时不画，免得画到第一根上。
      if (!picking && index === 0 && bars[0].time > start!) return
      const width = Math.max(1, Math.round(dpr))
      ctx.fillStyle = color()
      ctx.fillRect(Math.round(column(index) - width / 2), 0, width, Math.ceil(height * dpr))
    },
  }
}
