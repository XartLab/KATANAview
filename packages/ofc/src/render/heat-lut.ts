// render/heat-lut.ts —— 订单簿热图调色板 LUT（CERE-334）。
//
// 八套 TapeDelta 命名色带（Viridis 默认 / Thermal / Ocean / Plasma / Inferno / Cyan Fire / Green Glow / Magma）
// 各由 ≥ 5 个锚点色线性插值成 256 档 RGBA Float32Array；Charting Library 兼容的双色/单色色系
// （rg / by / br / mono）以「常量 LUT」表示：bid 表与 ask 表各自铺满同一颜色，
// 因此 GPU 着色器与 Canvas2D 光栅共用同一张表、同一个取索引公式（heat_lut_index / heatLutIndex），
// 两路取色只差 8-bit 量化（≤ 1/255）。
//
// 强度（intensity）语义：value 在 [floor, scale] 内线性归一后开方（gamma 0.5，与 IntensityScaler.normalize
// 同口径），floor/scale 由引擎按 heatmapRange（'auto' = 自适应分位 / {min,max} 手动）给出。
// 本模块不依赖 canvas / 引擎私有状态，纯函数 + 常量表，供 vgpu-heatmap-renderer.ts 与 engine.ts 共用。

/** TapeDelta 八套色带 */
export type HeatRamp = 'viridis' | 'thermal' | 'ocean' | 'plasma' | 'inferno' | 'cyanFire' | 'greenGlow' | 'magma'
/** Charting Library 兼容双色/单色色系：rg=涨跌色（bid 主升 / ask 主跌）、by=蓝/橙、br=蓝/红、mono=单色密度 */
export type HeatSideScheme = 'rg' | 'by' | 'br' | 'mono'
export type HeatmapColorScheme = HeatRamp | HeatSideScheme

export const HEAT_RAMPS: readonly HeatRamp[] = ['viridis', 'thermal', 'ocean', 'plasma', 'inferno', 'cyanFire', 'greenGlow', 'magma']
export const HEAT_SIDE_SCHEMES: readonly HeatSideScheme[] = ['rg', 'by', 'br', 'mono']
export const HEAT_SCHEMES: readonly HeatmapColorScheme[] = [...HEAT_RAMPS, ...HEAT_SIDE_SCHEMES]

/** Charting Library / 文档里的键名 → 引擎键名（setOptions / 宿主 config 落盘值均可用这些别名） */
export const HEAT_SCHEME_ALIASES: Readonly<Record<string, HeatmapColorScheme>> = {
  'red-green': 'rg',
  redGreen: 'rg',
  'blue-yellow': 'by',
  blueYellow: 'by',
  'blue-red': 'br',
  blueRed: 'br',
  'cyan-fire': 'cyanFire',
  'green-glow': 'greenGlow',
}

/** 任意输入 → 合法色系键；未知值返回 null（调用方保留现值） */
export function normalizeHeatScheme(value: unknown): HeatmapColorScheme | null {
  if (typeof value !== 'string') return null
  if ((HEAT_SCHEMES as readonly string[]).includes(value)) return value as HeatmapColorScheme
  return HEAT_SCHEME_ALIASES[value] ?? null
}

export function isHeatRamp(scheme: HeatmapColorScheme): scheme is HeatRamp {
  return (HEAT_RAMPS as readonly string[]).includes(scheme)
}

/** LUT 档数（GPU 端 `lut: array<vec4f>` 的每表长度）与每档分量数（rgba，a 恒 1，对齐 vec4f） */
export const HEAT_LUT_SIZE = 256
export const HEAT_LUT_STRIDE = 4

/** 八套色带锚点（每套 ≥ 5 个，等距分布在 t∈[0,1]），暗端 = 低挂单量，亮端 = 挂单墙 */
export const HEAT_RAMP_ANCHORS: Readonly<Record<HeatRamp, readonly string[]>> = {
  viridis: ['#440154', '#3B528B', '#21918C', '#5EC962', '#FDE725'],
  thermal: ['#0B0B0B', '#5A0A0A', '#C81E00', '#FF8C00', '#FFD23F', '#FFFFFF'],
  ocean: ['#03081C', '#0B2A6B', '#1160B5', '#22A6D6', '#8FE6F2'],
  plasma: ['#0D0887', '#7E03A8', '#CC4778', '#F89540', '#F0F921'],
  inferno: ['#000004', '#420A68', '#932667', '#DD513A', '#FCA50A', '#FCFFA4'],
  cyanFire: ['#04121F', '#0A4B7A', '#12A6D4', '#5CE8FF', '#E9FDFF'],
  greenGlow: ['#031A0D', '#0B5A2A', '#16A34A', '#6EF29A', '#E8FFEF'],
  magma: ['#000004', '#3B0F70', '#8C2981', '#DE4968', '#FE9F6D', '#FCFDBF'],
}

export type Rgb01 = readonly [r: number, g: number, b: number]

/** CSS 颜色字面量 → 0..1 RGB：支持 #rgb / #rrggbb / rgb() / rgba()；无法解析返回 fallback */
export function parseCssRgb(value: string, fallback: Rgb01 = [0.5, 0.5, 0.5]): Rgb01 {
  const s = value.trim()
  const hex6 = /^#([0-9a-f]{6})$/i.exec(s)
  if (hex6) {
    const n = parseInt(hex6[1], 16)
    return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
  }
  const hex3 = /^#([0-9a-f]{3})$/i.exec(s)
  if (hex3) {
    const [r, g, b] = hex3[1].split('').map((c) => parseInt(c + c, 16) / 255)
    return [r, g, b]
  }
  const rgb = /^rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/i.exec(s)
  if (rgb) return [Number(rgb[1]) / 255, Number(rgb[2]) / 255, Number(rgb[3]) / 255]
  return fallback
}

/** 锚点色 → size 档 RGBA Float32Array（相邻锚点间线性插值，锚点等距） */
export function buildHeatLut(anchors: readonly string[], size = HEAT_LUT_SIZE): Float32Array {
  const stops = anchors.map((a) => parseCssRgb(a))
  if (stops.length === 0) stops.push([0.5, 0.5, 0.5])
  const lut = new Float32Array(size * HEAT_LUT_STRIDE)
  const segs = stops.length - 1
  for (let i = 0; i < size; i++) {
    const t = size > 1 ? i / (size - 1) : 0
    let r: number
    let g: number
    let b: number
    if (segs <= 0) {
      ;[r, g, b] = stops[0]
    } else {
      const pos = t * segs
      const k = Math.min(segs - 1, Math.floor(pos))
      const f = pos - k
      const a = stops[k]
      const c = stops[k + 1]
      r = a[0] + (c[0] - a[0]) * f
      g = a[1] + (c[1] - a[1]) * f
      b = a[2] + (c[2] - a[2]) * f
    }
    const o = i * HEAT_LUT_STRIDE
    lut[o] = r
    lut[o + 1] = g
    lut[o + 2] = b
    lut[o + 3] = 1
  }
  return lut
}

/** 单色常量 LUT（双色/单色色系的 bid/ask 表）：全部档位同一颜色 */
export function flatHeatLutRgb(rgb: Rgb01, size = HEAT_LUT_SIZE): Float32Array {
  const lut = new Float32Array(size * HEAT_LUT_STRIDE)
  for (let i = 0; i < size; i++) {
    const o = i * HEAT_LUT_STRIDE
    lut[o] = rgb[0]
    lut[o + 1] = rgb[1]
    lut[o + 2] = rgb[2]
    lut[o + 3] = 1
  }
  return lut
}

export function flatHeatLut(color: string, size = HEAT_LUT_SIZE): Float32Array {
  return flatHeatLutRgb(parseCssRgb(color), size)
}

/** 八套色带的 256 档 LUT（模块加载时一次性构建，8 × 256 × 4 floats） */
export const HEAT_RAMP_LUTS: Readonly<Record<HeatRamp, Float32Array>> = Object.fromEntries(
  HEAT_RAMPS.map((ramp) => [ramp, buildHeatLut(HEAT_RAMP_ANCHORS[ramp])]),
) as Record<HeatRamp, Float32Array>

/**
 * 强度 → LUT 档下标。与 WGSL `heat_lut_index` 逐字同式：floor(clamp(t) × 255 + 0.5)——
 * 不用 Math.round / round()，避免 JS（half-up）与 WGSL（half-even）在 .5 边界上差一档。
 */
export function heatLutIndex(intensity: number): number {
  const t = intensity <= 0 || Number.isNaN(intensity) ? 0 : intensity >= 1 ? 1 : intensity
  return Math.floor(t * (HEAT_LUT_SIZE - 1) + 0.5)
}

/** GPU 端取索引函数（着色器原样嵌入，保证与 heatLutIndex 同式） */
export const HEAT_LUT_WGSL = /* wgsl */ `
fn heat_lut_index(intensity: f32) -> u32 {
  return u32(floor(clamp(intensity, 0.0, 1.0) * ${HEAT_LUT_SIZE - 1}.0 + 0.5));
}
`

export function sampleHeatLut(lut: Float32Array, intensity: number): Rgb01 {
  const o = heatLutIndex(intensity) * HEAT_LUT_STRIDE
  return [lut[o], lut[o + 1], lut[o + 2]]
}

const hexCache = new WeakMap<Float32Array, string[]>()

function channelHex(v: number): string {
  const n = Math.max(0, Math.min(255, Math.floor(v * 255 + 0.5)))
  return n.toString(16).padStart(2, '0')
}

/** 强度 → '#rrggbb'（Canvas2D fillStyle）。每张 LUT 的 256 个字符串惰性缓存，光栅重建零字符串拼接。 */
export function heatLutHex(lut: Float32Array, intensity: number): string {
  let table = hexCache.get(lut)
  if (!table) {
    table = new Array<string>(HEAT_LUT_SIZE)
    hexCache.set(lut, table)
  }
  const idx = heatLutIndex(intensity)
  let s = table[idx]
  if (!s) {
    const o = idx * HEAT_LUT_STRIDE
    s = `#${channelHex(lut[o])}${channelHex(lut[o + 1])}${channelHex(lut[o + 2])}`
    table[idx] = s
  }
  return s
}

/** 一套色系落到 GPU/2D 的两张表：ramp 两表同一张；side 色系 bid/ask 各一张常量表。key 供缓存/光栅复合键。 */
export type HeatLutPair = {
  readonly bid: Float32Array
  readonly ask: Float32Array
  readonly key: string
}

export function heatLutPairFor(scheme: HeatmapColorScheme, side: { bid: string; ask: string }): HeatLutPair {
  if (isHeatRamp(scheme)) {
    const lut = HEAT_RAMP_LUTS[scheme]
    return { bid: lut, ask: lut, key: scheme }
  }
  return { bid: flatHeatLut(side.bid), ask: flatHeatLut(side.ask), key: `${scheme}|${side.bid}|${side.ask}` }
}

/**
 * 挂单量 → [0,1] 强度：(value − floor) / (scale − floor) 钳位后开方（gamma 0.5）。
 * value ≤ floor 或区间非法 → 0（不画）。与 WGSL 片元里的公式逐项对应。
 */
export function heatIntensity(value: number, floor: number, scale: number): number {
  const span = scale - floor
  if (!(span > 0) || !(value > floor)) return 0
  const r = (value - floor) / span
  return Math.sqrt(r >= 1 ? 1 : r)
}

/* ---------- 格子标量（PRD orderbook-heatmap.md §1 / §4） ---------- */

/** 格宽 ≥ 28px 且行高 ≥ 12px 才在格中心写量 */
export const HEAT_LABEL_MIN_CELL_W = 28
export const HEAT_LABEL_MIN_ROW_H = 12
export const HEAT_LABEL_FONT = '10px ui-monospace, monospace'
export const HEAT_LABEL_COLOR = '#B8BEC8'
/** 墙格（≥ 90 分位）白字 */
export const HEAT_WALL_LABEL_COLOR = '#FFFFFF'
export const HEAT_WALL_PERCENTILE = 0.9

export function heatLabelsVisible(cellW: number, rowH: number): boolean {
  return cellW >= HEAT_LABEL_MIN_CELL_W && rowH >= HEAT_LABEL_MIN_ROW_H
}

/** 值集合的 p 分位（ceil(p·n) − 1 名次，与 IntensityScaler 同口径）；空集 → +∞（无墙格） */
export function heatWallThreshold(values: readonly number[], percentile = HEAT_WALL_PERCENTILE): number {
  const n = values.length
  if (n === 0) return Infinity
  const sorted = Float64Array.from(values).sort()
  const p = Math.min(1, Math.max(0, percentile))
  return sorted[Math.min(n - 1, Math.max(0, Math.ceil(p * n) - 1))]
}
