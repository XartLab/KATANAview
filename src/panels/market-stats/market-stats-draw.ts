// SPDX-License-Identifier: AGPL-3.0-only
import type { Context2D } from '../kit/paint/paint-protocol'
import { statsX } from '../kit/table/stats-chart'

// 市场统计的三条小折线，画在同一块画布上。版式照 OpenMarket 的 Market Stats 截图（2026-10-08 读自其用户指南）：
// - 最上面 TPS 一条（绿，带一点光晕），下面盘口深度两条（买绿卖红，纵轴按两条线的高低，不从 0 起）、成交流两条（从 0 起）；
// - 折线是直的（不像成交量统计那样平滑：点密，平滑了反而看不出跳动）；
// - 两段之间留一行给 DOM 的标题与比例条（行高 LABEL_HEIGHT，主体的 CSS 网格用同样的数）。
// 指着图时三段一起画一条竖线、每条线上一个点：三条小折线是同一段时间。

export const TPS_HEIGHT = 40
export const LABEL_HEIGHT = 28
const PAD = 4
const MARGIN = 0.08
const DOT = 2.5

export type MarketPalette = { up: string; down: string; guide: string; background: string }

/** 一段：从 top 起 height 高。 */
export type MarketBand = { top: number; height: number }
export type MarketLayout = { tps: MarketBand; depth: MarketBand; flow: MarketBand }

/** 画布高 height 时三段各在哪：TPS 定高，深度与成交流平分剩下的（跟主体 CSS 网格的 1fr 1fr 一样）。 */
export function marketLayout(height: number): MarketLayout {
  const spark = Math.max(0, (height - TPS_HEIGHT - 2 * LABEL_HEIGHT) / 2)
  const depth = { top: TPS_HEIGHT + LABEL_HEIGHT, height: spark }
  return { tps: { top: 0, height: TPS_HEIGHT }, depth, flow: { top: depth.top + spark + LABEL_HEIGHT, height: spark } }
}

/** 每条线：15 分钟的点，不知道的是 null（断开不画）。 */
export type MarketSeries = {
  tps: readonly (number | null)[]
  bid: readonly (number | null)[]
  ask: readonly (number | null)[]
  buy: readonly (number | null)[]
  sell: readonly (number | null)[]
}

export type MarketDrawOptions = { width: number; height: number; palette: MarketPalette; hover: number | null }

/** 一段里几条线共用的纵向范围。 */
export function valueRange(lines: readonly (readonly (number | null)[])[], zero: boolean): [number, number] {
  let low = Infinity
  let high = -Infinity
  for (const line of lines) {
    for (const value of line) {
      if (value === null) continue
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  if (!Number.isFinite(low)) return [0, 1]
  if (zero) return [0, high > 0 ? high * (1 + MARGIN) : 1]
  const pad = (high - low) * MARGIN || Math.abs(high) * MARGIN || 1
  return [low - pad, high + pad]
}

export function drawMarketStats(
  g: Context2D,
  series: MarketSeries,
  { width, height, palette, hover }: MarketDrawOptions,
): void {
  g.clearRect(0, 0, width, height)
  const layout = marketLayout(height)
  const count = series.tps.length
  const sections: { band: MarketBand; lines: [readonly (number | null)[], string][]; zero: boolean; glow: boolean }[] =
    [
      { band: layout.tps, lines: [[series.tps, palette.up]], zero: true, glow: true },
      {
        band: layout.depth,
        lines: [
          [series.ask, palette.down],
          [series.bid, palette.up],
        ],
        zero: false,
        glow: false,
      },
      {
        band: layout.flow,
        lines: [
          [series.sell, palette.down],
          [series.buy, palette.up],
        ],
        zero: true,
        glow: false,
      },
    ]
  g.lineWidth = 1.5
  g.lineJoin = 'round'
  for (const { band, lines, zero, glow } of sections) {
    if (band.height <= 2 * PAD) continue
    const [low, high] = valueRange(
      lines.map(([line]) => line),
      zero,
    )
    const y = (value: number) => band.top + band.height - PAD - ((value - low) / (high - low)) * (band.height - 2 * PAD)
    for (const [line, color] of lines) {
      g.beginPath()
      let drawing = false
      line.forEach((value, i) => {
        if (value === null) {
          drawing = false
          return
        }
        if (drawing) g.lineTo(statsX(i, width, count), y(value))
        else g.moveTo(statsX(i, width, count), y(value))
        drawing = true
      })
      g.strokeStyle = color
      if (glow) {
        g.shadowColor = color
        g.shadowBlur = 6
      }
      g.stroke()
      g.shadowBlur = 0
    }
    if (hover === null || hover >= count) continue
    const x = statsX(hover, width, count)
    g.fillStyle = palette.guide
    g.fillRect(Math.round(x) - 0.5, band.top, 1, band.height)
    for (const [line, color] of lines) {
      const value = line[hover]
      if (value === null || value === undefined) continue
      g.beginPath()
      g.arc(x, y(value), DOT + 1.5, 0, Math.PI * 2)
      g.fillStyle = palette.background
      g.fill()
      g.beginPath()
      g.arc(x, y(value), DOT, 0, Math.PI * 2)
      g.fillStyle = color
      g.fill()
    }
  }
}
