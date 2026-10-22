// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, SeriesType } from '@katanaview/chart'

// 双击 K 线或现价线打开设置（照 TradingView：双击主图的系列打开 Chart settings 的 Symbol 页；对齐表 docs/parity/tradingview.md 第 4.1 行，
// 帮助页 https://www.tradingview.com/support/solutions/43000748166-how-to-configure-your-supercharts/ 2026-10-15 读到的只有「双击价格线或柱打开设置」；
// 「线、面积也算系列」「落点是 Symbol 页」「容差几个像素」没写，按对齐表的转述，待核对）。
// 命中判断是纯函数，好测：宿主把双击的位置换成价格（价格 ± 几个像素换成价格容差）再来问。我们的「Symbol 页」是设置里的「样式」。

/** 点在价格线上、线类图上算「点中」的容差（CSS 像素）。 */
export const HIT_PIXELS = 5

/** 这些图型画的是收盘价连成的线或面，点中看收盘价；其余按这一根的最高最低价。 */
const CLOSE_ONLY = new Set<SeriesType>(['line', 'lineMarkers', 'step', 'area', 'hlcArea', 'baseline'])

/**
 * 点的价格 price 是不是落在这一根上：蜡烛、美国线这类按最高到最低（两头各加容差 tolerance），线类图按收盘价上下容差。
 * 隐藏图型不画主图，点不中。
 */
export function hitsBar(
  bar: Pick<Bar, 'high' | 'low' | 'close'>,
  price: number,
  seriesType: SeriesType,
  tolerance: number,
) {
  if (seriesType === 'hidden') return false
  const [low, high] = CLOSE_ONLY.has(seriesType) ? [bar.close, bar.close] : [bar.low, bar.high]
  return price >= low - tolerance && price <= high + tolerance
}

/** 点的价格是不是在现价线上（现价线贯穿整个绘图区，所以只看价格）。 */
export const hitsLastPriceLine = (price: number, lastClose: number, tolerance: number) =>
  Math.abs(price - lastClose) <= tolerance
