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

export function pricePill(ctx: CanvasRenderingContext2D, plotW: number, y: number, text: string, fg: string, bg: string, fontPx = 10) {
  ctx.font = `${fontPx}px ui-monospace, monospace`
  const w = ctx.measureText(text).width + 10
  ctx.fillStyle = fg
  ctx.fillRect(plotW, y - 8, w, 16)
  ctx.fillStyle = bg
  ctx.textAlign = 'left'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, plotW + 5, y)
}

export function label(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, color: string, fontPx = 9) {
  ctx.font = `${fontPx}px ui-monospace, monospace`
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

/** 足迹格数量文本：整数原样；小数按量级保留 0-3 位（避免 IEEE-754 尾数直接上屏）；≥1e4 用 k/M 缩写 */
export function fmtQty(v: number): string {
  if (!Number.isFinite(v)) return '0'
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}k`
  if (Number.isInteger(v)) return String(v)
  const dp = a >= 100 ? 0 : a >= 10 ? 1 : a >= 1 ? 2 : 3
  const s = v.toFixed(dp)
  return dp > 0 ? s.replace(/\.?0+$/, '') : s
}

/** 带符号的 delta 文本（+/-），复用 fmtQty 的量级规则 */
export function fmtDelta(d: number): string {
  if (d > 0) return `+${fmtQty(d)}`
  if (d < 0) return `-${fmtQty(-d)}`
  return '0'
}

/** 数字格式（CERE-330）：auto = 各函数自己的 K/M 阈值；raw = 不缩写；k = 一律千位 K（≥1e6 仍 M，0 → "0"） */
export type NumberFormat = 'auto' | 'raw' | 'k'

/** k 格式：0 → "0"；≥1e6 → x.xM；其余 x.xK（含 <1e3，例如 450 → "0.5K"） */
function fmtThousands(v: number): string {
  const a = Math.abs(v)
  if (a === 0) return '0'
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  return `${(v / 1e3).toFixed(1)}K`
}

/** USD 名义价值缩写（PRD v2 §1）：≥1e6 → 1.2M，≥1e3 → 450K，其余整数；format = raw 时一律整数，k 时一律千位 */
export function fmtNotional(v: number, format: NumberFormat = 'auto'): string {
  if (!Number.isFinite(v)) return '0'
  if (format === 'raw') return v.toFixed(0)
  if (format === 'k') return fmtThousands(v)
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (a >= 1e3) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(0)
}

/** Coin 单位：保留 2 位小数（PRD v2 §1）；≥1e4 用 K 缩写；format = raw 时一律 2 位小数，k 时一律千位 */
export function fmtCoin(v: number, format: NumberFormat = 'auto'): string {
  if (!Number.isFinite(v)) return '0'
  if (format === 'raw') return v.toFixed(2)
  if (format === 'k') return fmtThousands(v)
  const a = Math.abs(v)
  if (a >= 1e6) return `${(v / 1e6).toFixed(1)}M`
  if (a >= 1e4) return `${(v / 1e3).toFixed(1)}K`
  return v.toFixed(2)
}

/** 带符号：+/−，0 不带号 */
export function fmtSigned(v: number, f: (n: number) => string): string {
  if (v > 0) return `+${f(v)}`
  if (v < 0) return `-${f(-v)}`
  return f(0)
}
