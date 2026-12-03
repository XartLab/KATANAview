// SPDX-License-Identifier: AGPL-3.0-only
import { formatQuantity } from '@katana-ui/react/quant/format'
import { CVD_MAX, CVD_SHARE, TIME_AXIS_HEIGHT, VOLUME_MAX, VOLUME_SHARE, type HeatmapLegend } from './heatmap-view'
import { paletteById, paletteGradient } from './palettes'

// 热力图图例的纯逻辑：把设置与画家回报的读数（status.legend）整理成图例上写的字。
// 数字一律来自画法本身（颜色上下限、气泡半径与量），不在这里另算一套映射。

/**
 * 挂单量与成交量的单位：稳定币计价的加密现货与永续，盘口与成交的量是基础币数量；
 * 期货、期权、币本位的量可能是合约张数，单位不确定，不猜，返回 null（图例里只写数）。
 * 判据跟图表摘要的 volumeUnitOf 一致（panels/chart/chart-ask.ts）；面板之间不互相引入，这里留一份。
 */
export function amountUnitOf(
  instrument: { category: string; product: string; base: string; quote: string } | null,
): string | null {
  if (!instrument || instrument.category !== 'crypto') return null
  if (instrument.product !== 'spot' && instrument.product !== 'perp') return null
  return instrument.quote === 'USDT' || instrument.quote === 'USDC' ? instrument.base : null
}

/** 图例里的一个量：数字照数量的通用写法（不到 1 留 3 位有效数字，大数缩写），带单位；没有读数是「—」。 */
export function legendAmount(value: number | null | undefined, unit: string | null): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  const text = formatQuantity(value, 'base')
  return unit ? `${text} ${unit}` : text
}

/** 圆样最大半径（CSS 像素）：图例每段只占一行，设置里的气泡最大半径可到 60，所以两个圆按同一比例缩到最大的这么大，面积之比不变。 */
export const SAMPLE_MAX_RADIUS = 8

/** 图例里两个圆样的半径：按真实半径画，最大的超过 SAMPLE_MAX_RADIUS 时两个一起等比缩小。 */
export function sampleRadii(bubbles: NonNullable<HeatmapLegend['bubbles']>): { median: number; large: number } {
  const factor = Math.min(1, SAMPLE_MAX_RADIUS / bubbles.large.radius)
  return { median: bubbles.median.radius * factor, large: bubbles.large.radius * factor }
}

/** 热力色条的 CSS 渐变：当前色板，左低右高（跟着色用的色标是同一份）。 */
export const heatGradient = (palette: string): string => paletteGradient(paletteById(palette))

/**
 * 图例底边离画布底边多高（CSS 长度）：时间轴、再加上画着的成交量条与 CVD 条（高度公式同画法：像素上限与占画面高度的几成取小），
 * 不盖住它们。百分数是画布整个高度，减掉时间轴就是画法里的 plotHeight。3D 没有这些条，调用方不用它。
 */
export function legendBottom(volume: boolean, cvd: boolean): string {
  const plot = `(100% - ${TIME_AXIS_HEIGHT}px)`
  const strips = [
    volume ? `min(${VOLUME_MAX}px, ${plot} * ${VOLUME_SHARE})` : '0px',
    cvd ? `min(${CVD_MAX}px, ${plot} * ${CVD_SHARE})` : '0px',
  ]
  return `calc(${TIME_AXIS_HEIGHT}px + ${strips.join(' + ')} + var(--space-1))`
}
