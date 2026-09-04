// @katana/ofc paint —— 绘制小工具（从 engine.ts 的 /* 绘制小工具 */ 区块原样移出）

import type { EngineTheme } from './types'

export function heatColor(v: number): string {
  // 深蓝 → 青 → 黄 热力渐变（对数强化低值可见性）
  const s = Math.min(1, Math.log1p(v * 12) / Math.log1p(12))
  if (s < 0.5) {
    const k = s / 0.5
    return `rgba(${Math.round(20 + 10 * k)}, ${Math.round(60 + 140 * k)}, ${Math.round(140 + 90 * k)}, ${0.14 + 0.4 * s})`
  }
  const k = (s - 0.5) / 0.5
  return `rgba(${Math.round(30 + 215 * k)}, ${Math.round(200 + 40 * k)}, ${Math.round(230 - 160 * k)}, ${0.34 + 0.42 * s})`
}

export function withAlpha(hex: string, a: number): string {
  if (hex.startsWith('rgb')) return hex
  const n = parseInt(hex.slice(1), 16)
  const r = (n >> 16) & 255
  const g = (n >> 8) & 255
  const b = n & 255
  return `rgba(${r}, ${g}, ${b}, ${a})`
}

export function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath()
  ctx.moveTo(x1, y1)
  ctx.lineTo(x2, y2)
  ctx.stroke()
}

export function line2(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number, style: string) {
  const prev = ctx.strokeStyle
  ctx.strokeStyle = style
  line(ctx, x1, y1, x2, y2)
  ctx.strokeStyle = prev
}

export function pricePill(ctx: CanvasRenderingContext2D, plotW: number, y: number, text: string, fg: string, bg: string) {
  ctx.font = '10px ui-monospace, monospace'
  const w = ctx.measureText(text).width + 10
  ctx.fillStyle = fg
  ctx.fillRect(plotW, y - 8, w, 16)
  ctx.fillStyle = bg
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, plotW + 5, y)
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string) {
  ctx.font = '9px ui-monospace, monospace'
  ctx.fillStyle = color
  ctx.textAlign = 'left'
  ctx.textBaseline = 'bottom'
  ctx.fillText(text, x, y)
}

export function tooltip(ctx: CanvasRenderingContext2D, x: number, y: number, lines: string[], t: EngineTheme) {
  ctx.font = '10px ui-monospace, monospace'
  const w = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 16
  const h = lines.length * 14 + 10
  ctx.fillStyle = withAlpha(t.bg, 0.92)
  ctx.fillRect(x, y, w, h)
  ctx.strokeStyle = t.grid
  ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1)
  ctx.fillStyle = t.text
  ctx.textAlign = 'left'
  ctx.textBaseline = 'top'
  lines.forEach((l, i) => ctx.fillText(l, x + 8, y + 6 + i * 14))
}

export function fmt(price: number, tick: number): string {
  const dp = tick >= 1 ? 0 : tick >= 0.01 ? 2 : tick >= 0.001 ? 3 : 4
  return price.toFixed(dp)
}
