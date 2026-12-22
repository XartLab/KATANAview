// SPDX-License-Identifier: AGPL-3.0-only
// OpenMarket 订单簿设置中四组五级色阶的实测色值（2026-12-22，#2983）。
const ramps: Record<string, string[]> = {
  default: ['#453781', '#2d6583', '#3cbb75', '#8bd050', '#e3ee1b'],
  sunset: ['#4b251e', '#c84e29', '#f0a04b', '#fced86', '#ffffff'],
  ocean: ['#003366', '#004080', '#1b6f93', '#39a9d9', '#6ccff6'],
  storm: ['#1c1e1f', '#007f99', '#2ebf8c', '#ffe600', '#ffffff'],
}

// 2026-12-22 核对 OpenMarket Orderbook-D2ahvKmg.js 的级距、标尺及字号（#2983）。
// 全本的 P80 和 P99 给热力条定上下界，滑块的 0–100 映射到 0.5–2 倍。
export type HeatRange = { min: number; max: number }
export function heatRange(p80: number, p99: number, sensitivity: number): HeatRange {
  const max = (1.5 * p99) / (0.5 + 1.5 * (sensitivity / 100))
  return { min: Math.max(p80, max / 5), max }
}

export function heatColor(theme: string, amount: number, range: HeatRange): string | null {
  if (!(amount > 0) || amount < range.min) return null
  // 同量盘口或高灵敏度下分位阈值可能交叉，此时直接在阈值处分两级。
  const intensity =
    range.max > range.min ? Math.min(1, (amount - range.min) / (range.max - range.min)) : Number(amount > range.min)
  const ramp = ramps[theme] ?? ramps.default!
  const index = intensity * (ramp.length - 1)
  const low = Math.floor(index)
  const high = Math.ceil(index)
  return low === high
    ? ramp[low]!
    : 'color-mix(in srgb, ' + ramp[high] + ' ' + (index - low) * 100 + '%, ' + ramp[low] + ')'
}

// 单档条取本侧峰值，默认在「数量 + 总计」两列内最长 65%，总计列 80px，其余两列等宽。
// 最小 10px，使微小挂单与真正的空档在视觉上仍可区分。
export function sizeStyle(ratio: number, width: number, opacity: number, graduated: boolean) {
  const [bar, text] = ratio < 0.1 ? [0.15, 0.45] : ratio < 0.5 ? [0.25, 0.6] : ratio < 0.8 ? [0.5, 0.8] : [0.75, 1]
  const fraction = graduated ? ratio ** 0.55 : ratio
  return {
    width: width > 0 ? fraction * width + '%' : 'max(10px, calc((100% + 80px) * ' + (fraction * 0.65) / 2 + '))',
    alpha: graduated ? bar! * (opacity / 75) : opacity / 100,
    text: graduated ? text! : 1,
  }
}

export const totalWidth = (total: number, scale: number) => Math.min(100, (50 * total) / scale)
