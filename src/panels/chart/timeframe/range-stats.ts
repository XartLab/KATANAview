// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { Frame } from '@katanaview/market/frames'
import { MAX_RANGE_DAYS, barDate, timeDate } from '../news/news-marks'
import type { RangeStats } from '../news/news-rail'

// 区间归因里「区间」的算法（#2189 第 6 节）：从日期范围工具的两个端点得出起止交易日，涨跌从图上自己的 K 线算。
// 公式照 PokieTicker 的 CandlestickChart.tsx 的 priceChange（区间涨跌 =（末根收盘 − 首根开盘）/ 首根开盘），
// 2026-11-27 读自其源码；那个仓库是外部代码，只借流程与这条公式。

/** 区间的起止交易日：两个端点（画图的时间，秒）取日期，先后不论；日、周、月线按 UTC（柱时间是交易日 UTC 0 点），日内按交易所时区。 */
export function rangeDates(
  points: readonly [number, number],
  frame: Frame,
  zone: string,
): { from: string; to: string } {
  const [a, b] = points.map((sec) => timeDate(sec * 1000, frame, zone)).sort()
  return { from: a, to: b }
}

/** 含两端的自然日数：超过 800（服务对区间的上限）就不请求。 */
export const naturalDays = (from: string, to: string): number =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1

export const rangeTooLong = (from: string, to: string): boolean => naturalDays(from, to) > MAX_RANGE_DAYS

/** 区间里的价：首根开、末根收、最高、最低、交易日数与涨跌；区间里没有 K 线（没载入、开盘价不是正数）是 null，不编。 */
export function rangeStats(
  bars: readonly Bar[],
  frame: Frame,
  zone: string,
  from: string,
  to: string,
): RangeStats | null {
  const inside = bars.filter((bar) => {
    const date = barDate(bar, frame, zone)
    return date >= from && date <= to
  })
  const first = inside[0]
  const last = inside.at(-1)
  if (!first || !last || !(first.open > 0)) return null
  // 循环求最高最低：1 分钟线框几百个交易日有十几万根，Math.max(...数组) 的参数个数会撑爆调用栈。
  let high = -Infinity
  let low = Infinity
  const dates = new Set<string>()
  for (const bar of inside) {
    if (bar.high > high) high = bar.high
    if (bar.low < low) low = bar.low
    dates.add(barDate(bar, frame, zone))
  }
  return {
    open: first.open,
    close: last.close,
    high,
    low,
    days: dates.size,
    change: (last.close - first.open) / first.open,
  }
}
