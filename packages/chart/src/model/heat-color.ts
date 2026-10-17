// SPDX-License-Identifier: AGPL-3.0-only
// 热力的配色：挂单量 → 色板上的位置 → 颜色。纯计算，GPU 着色器做的是同一件事（gpu/heatmap-layer.ts），这里给单测与颜色表用。
// 映射照 ATAS Heatmap 的 Cut-off：低于下限（Cut-off Lower 百分位）的不画，高于上限（Cut-off Upper 百分位）的取最热端，
// 中间线性。

/** 色标：位置（0–1）与颜色（#rrggbb）。位置升序。 */
export type HeatStop = readonly [position: number, color: string]

/** 颜色表多少档。GPU 那边是一张 256 × 1 的纹理。 */
export const HEAT_LUT_SIZE = 256

export type Rgb = readonly [number, number, number]

function hex(color: string): Rgb {
  const value = Number.parseInt(color.replace('#', '').slice(0, 6), 16)
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255]
}

/** 色板上 t（0–1）处的颜色：相邻两个色标之间按 sRGB 分量线性插值，两头之外取端点的颜色。 */
export function paletteColor(stops: readonly HeatStop[], t: number): Rgb {
  if (stops.length === 0) return [0, 0, 0]
  const at = Math.min(1, Math.max(0, t))
  if (at <= stops[0][0]) return hex(stops[0][1])
  for (let index = 1; index < stops.length; index += 1) {
    const [position, color] = stops[index]
    if (at > position) continue
    const [before, from] = stops[index - 1]
    const f = position === before ? 1 : (at - before) / (position - before)
    const a = hex(from)
    const b = hex(color)
    const mix = (i: 0 | 1 | 2) => Math.round(a[i] + (b[i] - a[i]) * f)
    return [mix(0), mix(1), mix(2)]
  }
  return hex(stops[stops.length - 1][1])
}

/** 颜色表：HEAT_LUT_SIZE 档 RGBA。invert 为真时反过来（ATAS 的 Invert palette）。 */
export function heatLut(stops: readonly HeatStop[], invert = false): Uint8Array {
  const out = new Uint8Array(HEAT_LUT_SIZE * 4)
  for (let index = 0; index < HEAT_LUT_SIZE; index += 1) {
    const t = index / (HEAT_LUT_SIZE - 1)
    const [r, g, b] = paletteColor(stops, invert ? 1 - t : t)
    out.set([r, g, b, 255], index * 4)
  }
  return out
}

/** 一格在色板上的位置：没挂单或低于下限不画（null）；到上限及以上取 1；之间线性。 */
export function heatPosition(value: number, lower: number, upper: number): number | null {
  if (!(value > 0) || value < lower) return null
  if (value >= upper) return 1
  return (value - lower) / (upper - lower)
}

/** 一格的颜色；不画返回 null。 */
export function heatColor(value: number, lower: number, upper: number, stops: readonly HeatStop[]): Rgb | null {
  const position = heatPosition(value, lower, upper)
  return position === null ? null : paletteColor(stops, position)
}
