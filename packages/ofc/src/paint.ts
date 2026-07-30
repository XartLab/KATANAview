// @katana/ofc paint —— 绘制小工具（从 engine.ts 的 /* 绘制小工具 */ 区块原样移出）

import type { EngineTheme } from './types'

// ─── 热力感知色带（issue #ofc-visual-parity Task 3） ──────────────────────────
//
// 选型：Viridis（而非 Turbo）——本包的验收要求"强度单调递增时感知亮度单调递增"，
// Viridis 按设计就是感知均匀且亮度单调的色带（深紫→蓝→绿→黄，逐档变亮，中途不回落）；
// Turbo 为修正 jet 的问题而生，整体也偏单调但收尾处有轻微非单调风险，不如 Viridis 稳妥。
//
// 下表控制点是按记忆手工取的 Viridis 近似采样（非直接摘自 matplotlib 官方查色表），
// 用于"色带长什么样"这件事已经足够；已验证过这 9 个点的感知亮度
// （0.2126R+0.7152G+0.0722B）逐点严格递增（约 21→55→80→100→120→141→170→197→222），
// 线性插值是逐通道仿射变换，亮度本身对 RGB 也是仿射的，因此任意两点之间的插值亮度
// 同样单调——256 档 LUT 整体单调有保证,不依赖控制点数值来自哪张权威表。
const VIRIDIS_STOPS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0.0, 68, 1, 84],
  [0.13, 71, 44, 122],
  [0.25, 59, 81, 139],
  [0.38, 44, 113, 142],
  [0.5, 33, 144, 141],
  [0.63, 39, 173, 129],
  [0.75, 92, 200, 99],
  [0.88, 170, 220, 50],
  [1.0, 253, 231, 37],
]

const LUT_SIZE = 256
const ALPHA_STEPS = 32

function interpolateViridis(t: number): [number, number, number] {
  const clamped = Math.min(1, Math.max(0, t))
  for (let i = 0; i < VIRIDIS_STOPS.length - 1; i++) {
    const [t0, r0, g0, b0] = VIRIDIS_STOPS[i]
    const [t1, r1, g1, b1] = VIRIDIS_STOPS[i + 1]
    if (clamped >= t0 && clamped <= t1) {
      const f = t1 > t0 ? (clamped - t0) / (t1 - t0) : 0
      return [r0 + (r1 - r0) * f, g0 + (g1 - g0) * f, b0 + (b1 - b0) * f]
    }
  }
  const last = VIRIDIS_STOPS[VIRIDIS_STOPS.length - 1]
  return [last[1], last[2], last[3]]
}

/** 256 档 RGB 查色表——模块加载时构建一次，绘制路径只做数组下标访问 */
const COLOR_LUT: ReadonlyArray<readonly [number, number, number]> = Array.from({ length: LUT_SIZE }, (_, i) =>
  interpolateViridis(i / (LUT_SIZE - 1)),
)

function quantizeIntensityIndex(intensity: number): number {
  const v = Math.min(1, Math.max(0, intensity))
  return Math.round(v * (LUT_SIZE - 1))
}

function quantizeAlphaIndex(alpha: number): number {
  const a = Math.min(1, Math.max(0, alpha))
  return Math.round(a * (ALPHA_STEPS - 1))
}

/** alpha 量化到 32 档后是否落在第 0 档（渲染上等于完全不可见）——热力绘制路径用它
 *  替代旧的 `if (v < 0.03) continue` 硬地板：旧地板会把低值背景整片抠掉，恰恰是
 *  "持久场"读起来连续的关键部分；现在只在 alpha 量化后真正等于 0 才跳过。 */
export function alphaRoundsToZero(alpha: number): boolean {
  return quantizeAlphaIndex(alpha) === 0
}

// fillStyle 字符串是每格一次的堆分配，是这条热路径里最热的分配点——
// 256（强度档）× 32（alpha 档）的扁平缓存,首次命中才拼字符串,以后原样复用同一个引用。
const STYLE_CACHE: (string | undefined)[] = new Array(LUT_SIZE * ALPHA_STEPS)

/** 强度 [0,1] + alpha [0,1] → 缓存的 rgba(...) 字符串。旧签名是 heatColor(v)（强度和 alpha
 *  揉在一起）；现在拆开两个独立参数，导出名不变（调用方只改传参，不改导入路径）。 */
export function heatColor(intensity: number, alpha: number): string {
  const ii = quantizeIntensityIndex(intensity)
  const ai = quantizeAlphaIndex(alpha)
  const key = ii * ALPHA_STEPS + ai
  const cached = STYLE_CACHE[key]
  if (cached) return cached
  const [r, g, b] = COLOR_LUT[ii]
  const a = ai / (ALPHA_STEPS - 1)
  const style = `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${a.toFixed(3)})`
  STYLE_CACHE[key] = style
  return style
}

/** 大单数量级缩写：<1000 整数；≥1e3/1e6/1e9 分别 K/M/B 后缀，
 *  尾数 <10 保留一位小数（3.5M），否则不带小数（32M、803K）。 */
export function fmtMagnitude(n: number): string {
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  if (abs < 1000) return `${sign}${Math.round(abs)}`
  const units: ReadonlyArray<readonly [number, string]> = [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ]
  for (const [div, suffix] of units) {
    if (abs >= div) {
      const mantissa = abs / div
      const decimals = mantissa < 10 ? 1 : 0
      return `${sign}${mantissa.toFixed(decimals)}${suffix}`
    }
  }
  return `${sign}${Math.round(abs)}`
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
