// SPDX-License-Identifier: AGPL-3.0-only
import type { BarFootprint } from '../model/footprint'
import type { FootprintColors, FootprintContent, FootprintMode } from '../model/types'
import { paletteColor, type HeatStop } from '../model/heat-color'
import { withAlpha } from './canvas'

// 足迹格子的配色（Color scheme）：Canvas2D 画法（footprint.ts）与 GPU 画法（footprint-instances.ts）共用同一份。

const SHADES = 8
const MIN_ALPHA = 0.12
const MAX_ALPHA = 0.7
/** 一层足迹的画法：内容、显示方式、配色（第一层来自选项本身，叠加的第二层来自 additional）。 */
export type Layer = { content: FootprintContent; mode: FootprintMode; colors: FootprintColors }

/** 热力色板（Heatmap by Volume / Trades / Delta）：深蓝 → 青 → 黄 → 红，跟热力图的冷热一个方向。 */
const HEAT: readonly HeatStop[] = [
  [0, '#14305c'],
  [0.35, '#1f7fa8'],
  [0.6, '#3fb68b'],
  [0.8, '#e0c14a'],
  [1, '#e8503a'],
]
const HEAT_STEPS = 16
export const PROFILES = new Set<FootprintMode>([
  'bidAskProfile',
  'volumeProfile',
  'tradesProfile',
  'deltaProfile',
  'posNegDelta',
])

/** 一层的格子颜色（Canvas2D 与 GPU 画法共用）：返回「第 row 行、side 那一边（all 整格 / buy / sell）」的颜色，null 不铺。 */
export function cellFill(
  colors: { up: string; down: string; text: string },
  layer: Layer,
  footprint: BarFootprint,
): (row: number, side: 'all' | 'buy' | 'sell') => string | null {
  const { rows, maxVolume, maxDelta, maxTrades, maxSide } = footprint
  const profile = PROFILES.has(layer.mode)
  const share = (value: number, max: number) => (max > 0 ? Math.min(1, Math.abs(value) / max) : 0)
  // 深浅分 8 档（同色同深浅的一次填完）；长条类的底子更实一点，不然短的看不见。
  const shade = (color: string, t: number) => {
    const level = Math.min(SHADES - 1, Math.floor(t * SHADES))
    const low = profile ? 0.35 : MIN_ALPHA
    return withAlpha(color, low + ((MAX_ALPHA - low) * level) / (SHADES - 1))
  }
  const heat = (t: number) => {
    const [r, g, b] = paletteColor(HEAT, Math.round(t * (HEAT_STEPS - 1)) / (HEAT_STEPS - 1))
    return `rgba(${r},${g},${b},0.85)`
  }
  return (row, side) => {
    const buy = rows.buy[row]
    const sell = rows.sell[row]
    const delta = buy - sell
    const own = side === 'buy' ? buy : side === 'sell' ? sell : 0
    const sided = side === 'buy' ? colors.up : colors.down
    switch (layer.colors) {
      case 'none':
        return profile ? withAlpha(colors.text, 0.35) : null
      case 'solid':
        return withAlpha(colors.text, profile ? 0.4 : 0.14)
      case 'delta':
        return side === 'all'
          ? shade(delta >= 0 ? colors.up : colors.down, share(delta, maxDelta))
          : shade(sided, share(own, maxSide))
      case 'volumeProportion':
        return shade(colors.text, side === 'all' ? share(rows.volume[row], maxVolume) : share(own, maxSide))
      case 'tradesProportion':
        return shade(colors.text, share(rows.trades[row], maxTrades))
      case 'bidAskProportion':
        return side === 'all'
          ? shade(buy >= sell ? colors.up : colors.down, share(Math.max(buy, sell), maxSide))
          : shade(sided, share(own, maxSide))
      case 'heatVolume':
        return heat(side === 'all' ? share(rows.volume[row], maxVolume) : share(own, maxSide))
      case 'heatTrades':
        return heat(share(rows.trades[row], maxTrades))
      case 'heatDelta':
        return heat(share(delta, maxDelta))
    }
  }
}
