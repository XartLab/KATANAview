// SPDX-License-Identifier: AGPL-3.0-only
import { area, curveMonotoneX, line } from 'd3-shape'
import type { Context2D } from '../paint/paint-protocol'

// 统计面板（成交量统计、流动性统计）共用的双线图。照 OpenMarket 的 Volume Stats、Liquidity Stats 截图
// （2026-10-08 读自其用户指南）：
// - 两条平滑的线（买绿、卖红）铺满宽度，没有坐标轴与网格；
// - 两线之间铺上面那条线的颜色（淡），两线下面都铺一层很淡的中性色；
// - 指针下的那一格画一条竖线，两条线上各一个点（点外面一圈底色，压在线上分得开）。
// 平滑用 d3-shape 的 monotoneX：曲线不冲过数据点，量不会画成负的、也不会凭空冒出峰。
// 没有数的格（NaN，例：数据源那一段没有记录）断开不画，不连成一条假的线。

export type StatsChartPalette = { up: string; down: string; neutral: string; guide: string; background: string }

/** 从元素上读主题色（主线程用）。 */
export function readStatsPalette(element: Element): StatsChartPalette {
  const style = getComputedStyle(element)
  const css = (name: string) => style.getPropertyValue(name).trim()
  return {
    up: css('--pnl-up'),
    down: css('--pnl-down'),
    neutral: css('--ink-100'),
    guide: css('--ink-400'),
    background: css('--kc-surface'),
  }
}

export type StatsChartOptions = {
  width: number
  height: number
  palette: StatsChartPalette
  /** 指针下的那一格；没有是 null。 */
  hover: number | null
  /** 纵轴从 0 起（量）；false 时按两条线的最低、最高留一点边（流动性这种不贴着 0 走的）。 */
  zero: boolean
}

const TOP = 8
const BOTTOM = 4
/** 左右各留几像素，线头不被画布切掉。 */
const INSET = 2
/** 不从 0 起时，上下各留出范围的几成。 */
const MARGIN = 0.08
const TINT = 0.12
const NEUTRAL = 0.04
const DOT = 3

/** 第 i 个点的横坐标：左右各留 INSET，点均匀铺满。 */
export const statsX = (i: number, width: number, count: number) =>
  count <= 1 ? width / 2 : INSET + (i * (width - 2 * INSET)) / (count - 1)

/** 指针在第几格（四舍五入到最近的点）。 */
export function statsIndex(x: number, width: number, count: number): number {
  if (count <= 1) return 0
  const step = (width - 2 * INSET) / (count - 1)
  return Math.min(count - 1, Math.max(0, Math.round((x - INSET) / step)))
}

/** 两条线的纵向范围。 */
export function statsRange(a: readonly number[], b: readonly number[], zero: boolean): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (const value of [...a, ...b]) {
    if (!Number.isFinite(value)) continue
    low = Math.min(low, value)
    high = Math.max(high, value)
  }
  if (!Number.isFinite(low)) return [0, 1]
  if (zero) return [0, high > 0 ? high * (1 + MARGIN) : 1]
  const pad = (high - low) * MARGIN || Math.abs(high) * MARGIN || 1
  return [low - pad, high + pad]
}

export function drawStatsChart(
  g: Context2D,
  a: readonly number[],
  b: readonly number[],
  { width, height, palette, hover, zero }: StatsChartOptions,
): void {
  g.clearRect(0, 0, width, height)
  const count = Math.max(a.length, b.length)
  if (count === 0) return
  const [low, high] = statsRange(a, b, zero)
  const bottom = height - BOTTOM
  const x = (i: number) => statsX(i, width, count)
  const y = (value: number) => bottom - ((value - low) / (high - low)) * (bottom - TOP)
  const context = g as CanvasRenderingContext2D
  const curve = line<number>()
    .defined(Number.isFinite)
    .x((_, i) => x(i))
    .y(y)
    .curve(curveMonotoneX)
    .context(context)
  const below = area<number>()
    .defined(Number.isFinite)
    .x((_, i) => x(i))
    .y0(bottom)
    .y1(y)
    .curve(curveMonotoneX)
    .context(context)
  const above = area<number>()
    .defined(Number.isFinite)
    .x((_, i) => x(i))
    .y0(0)
    .y1(y)
    .curve(curveMonotoneX)
    .context(context)
  // 一块区域 = 在 fill 那条线下面、又在 clip 那条线上面（或下面）的部分。
  const shade = (clip: () => void, fill: readonly number[], color: string, alpha: number) => {
    g.save()
    g.beginPath()
    clip()
    g.clip()
    g.beginPath()
    below(fill as number[])
    g.globalAlpha = alpha
    g.fillStyle = color
    g.fill()
    g.restore()
  }
  shade(() => above(b as number[]), a, palette.up, TINT)
  shade(() => above(a as number[]), b, palette.down, TINT)
  shade(() => below(b as number[]), a, palette.neutral, NEUTRAL)
  g.lineWidth = 1.5
  g.lineJoin = 'round'
  for (const [series, color] of [
    [a, palette.up],
    [b, palette.down],
  ] as const) {
    g.beginPath()
    curve(series as number[])
    g.strokeStyle = color
    g.stroke()
  }
  if (hover === null || hover >= count) return
  const at = x(hover)
  g.fillStyle = palette.guide
  g.fillRect(Math.round(at) - 0.5, 0, 1, height)
  for (const [series, color] of [
    [a, palette.up],
    [b, palette.down],
  ] as const) {
    const value = series[hover]
    if (value === undefined || !Number.isFinite(value)) continue
    g.beginPath()
    g.arc(at, y(value), DOT + 1.5, 0, Math.PI * 2)
    g.fillStyle = palette.background
    g.fill()
    g.beginPath()
    g.arc(at, y(value), DOT, 0, Math.PI * 2)
    g.fillStyle = color
    g.fill()
  }
}
