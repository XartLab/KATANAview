// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, CrosshairSnap, SeriesType } from './types'

// 十字线吸附：横线吸到十字线所在那根柱的开高低收之一。
// 取法照 lightweight-charts（5.2.1，2026-10-10 读自 src/model/magnet.ts 与 src/model/crosshair.ts）：Magnet / MagnetOHLC 模式
// 把候选价全部换成像素，按离指针的像素距离排序取最近的，单值序列只有收盘价这一个候选，OHLC 序列的候选是开高低收。
// 弱 / 强的分法照 TradingView 的磁吸（2026-10-10 读自帮助中心 "Drawing points don't snap to OHLC values correctly"）：
// Strong 无论离得多远都吸，Weak 只在靠近时吸；那一页只说「靠近」，没给距离，下面的 10px 是我们自己定的。
// TradingView 那一页讲的是绘图的点；把同一套规则用在十字线上是我们的取舍。ATAS 的 Snap Crosshair to Price 对齐表记的入口是
// Visual settings → Crosshair；2026-10-10 没能打开那页帮助，它吸附的具体规则没读到，所以这里没有照它定什么。

/** 弱吸附：指针离候选价不到这么多 CSS 像素才吸。TradingView 没公布数值，这个数是我们自己定的。 */
export const WEAK_SNAP_PX = 10

/** 每种图型画出来的价：画着开高低收的吸四个，高低柱吸高低，单值的线与面积只吸收盘（吸到看不见的价没有意义）。 */
const SNAP_FIELDS: Record<SeriesType, readonly (keyof Pick<Bar, 'open' | 'high' | 'low' | 'close'>)[]> = {
  candles: ['open', 'high', 'low', 'close'],
  hollow: ['open', 'high', 'low', 'close'],
  heikinAshi: ['open', 'high', 'low', 'close'],
  bars: ['open', 'high', 'low', 'close'],
  volumeBars: ['open', 'high', 'low', 'close'],
  footprint: ['open', 'high', 'low', 'close'],
  tpo: ['open', 'high', 'low', 'close'],
  orderFlow: ['open', 'high', 'low', 'close'],
  highLow: ['high', 'low'],
  // 价格型柱：Line break 的方块、Kagi 的线、Point & figure 的列，两头就是开与收（Kagi、P&F 的高低也是它们）。
  lineBreak: ['open', 'close'],
  kagi: ['high', 'low'],
  pointFigure: ['high', 'low'],
  hlcArea: ['high', 'low', 'close'],
  columns: ['close'],
  histogram: ['close'],
  line: ['close'],
  lineMarkers: ['close'],
  step: ['close'],
  area: ['close'],
  baseline: ['close'],
  // 隐藏图型不画价格，没有能吸的价。
  hidden: [],
}

/** 这根柱在这种图型下能吸的价（按开高低收的顺序，不是数的跳过）。 */
export function snapPrices(bar: Bar, type: SeriesType): number[] {
  return SNAP_FIELDS[type].map((field) => bar[field]).filter((price) => Number.isFinite(price))
}

/**
 * 指针在 y（CSS 像素，主图窗格里的坐标）时十字线横线该吸到的价；不吸（关着、弱吸附够不着、没有候选价）是 null。
 * 距离按像素算：对数、百分比价格轴上价差近的不一定像素近。离得一样近的取排在前面的（开高低收的顺序）。
 */
export function snapPrice(
  bar: Bar,
  type: SeriesType,
  y: number,
  yOf: (price: number) => number,
  snap: CrosshairSnap,
  /** 弱吸附的距离（CSS 像素）；强吸附不看它。 */
  weakRadius = WEAK_SNAP_PX,
): number | null {
  if (snap === 'off') return null
  let best: { price: number; distance: number } | null = null
  for (const price of snapPrices(bar, type)) {
    const distance = Math.abs(yOf(price) - y)
    if (!Number.isFinite(distance)) continue
    if (!best || distance < best.distance) best = { price, distance }
  }
  if (!best || (snap === 'weak' && best.distance >= weakRadius)) return null
  return best.price
}
