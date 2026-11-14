// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'

// 品种详情（#1730）的纯逻辑：由日 K 算成交量对均量、各段绩效，由 24 小时行情算涨跌额。
// 参照 TradingView 自选下方的详情区（2026-11-10 读自 cn.tradingview.com 的 Watchlist，AAPL）：成交量对 Avg. volume (30D) 的横条、
// 一排绩效格。绩效格的区间与计算口径 TradingView 页上没写，下面是我们自己定的（见各函数的注释），待用户验收。

const DAY = 24 * 60 * 60 * 1000

/** 均量看几个交易日：照 TradingView 的 Avg. volume (30D)。 */
export const AVERAGE_DAYS = 30
/** 日 K 要取多少根：一年（加密 365 根，A 股约 250 根）再留一点余量，算 1 年绩效要一根一年前的。 */
export const DAILY_BARS = 400

export type Period = '1W' | '1M' | '3M' | '6M' | 'YTD' | '1Y'
/** 绩效格从左到右的次序：由短到长，YTD 排在 6 个月后面（照 TradingView 各区间按长度排）。 */
export const PERIODS: readonly Period[] = ['1W', '1M', '3M', '6M', 'YTD', '1Y']

/** 涨跌额：由最新价和 24 小时涨跌幅倒推（昨收 = 最新价 ÷ (1 + 涨跌幅)）；两者对不上（涨跌幅 ≤ -100%）是 null。 */
export function priceChange(last: number, changePercent: number): number | null {
  const base = 1 + changePercent / 100
  if (!Number.isFinite(last) || !Number.isFinite(base) || base <= 0) return null
  return last - last / base
}

export type VolumeBar = {
  /** 最新一根日 K 的成交量。 */
  volume: number
  /** 它之前 30 根的平均成交量。 */
  average: number
  /** 最新一根收盘不低于开盘：横条着涨色，否则跌色。 */
  up: boolean
}

/**
 * 成交量对近 30 日均量。均量取最新一根之前的 30 根（不含它自己，当天的量没走完，掺进去会把均量拉低）；
 * 不足 30 根、均量为 0 是 null（写「无数据」，不拿更短的窗口凑）。
 */
export function volumeVersusAverage(bars: readonly Bar[]): VolumeBar | null {
  const last = bars.at(-1)
  if (!last || bars.length <= AVERAGE_DAYS) return null
  const window = bars.slice(-AVERAGE_DAYS - 1, -1)
  const average = window.reduce((sum, bar) => sum + bar.volume, 0) / AVERAGE_DAYS
  if (!Number.isFinite(average) || average <= 0 || !Number.isFinite(last.volume)) return null
  return { volume: last.volume, average, up: last.close >= last.open }
}

const startOfDay = (time: number) => Math.floor(time / DAY) * DAY

/** 一个绩效区间的起点（毫秒）：之前最后一根收盘价就是基准。日历按 UTC 算（交易所当地日历待核对，只在跨年、跨月的那一天可能差一根）。 */
function anchorOf(period: Period, now: number): number {
  const date = new Date(now)
  const back = (months: number) => {
    const from = new Date(now)
    from.setUTCMonth(date.getUTCMonth() - months)
    return from.getTime()
  }
  switch (period) {
    case '1W':
      return now - 7 * DAY
    case '1M':
      return back(1)
    case '3M':
      return back(3)
    case '6M':
      return back(6)
    case 'YTD':
      return Date.UTC(date.getUTCFullYear(), 0, 1)
    case '1Y':
      return back(12)
  }
}

/**
 * 各区间的涨跌幅（百分数）：最新价对「区间起点那天之前最后一根日 K 的收盘价」。起点之前没有日 K（历史没取到那么早）的区间是 null，
 * 界面写「—」，不拿第一根凑。last 是最新价（实时行情），没有就用最后一根日 K 的收盘。
 */
export function performanceOf(
  bars: readonly Bar[],
  last: number | null,
  now: number,
): Readonly<Record<Period, number | null>> {
  const latest = last ?? bars.at(-1)?.close ?? null
  const result = {} as Record<Period, number | null>
  for (const period of PERIODS) {
    result[period] = null
    if (latest === null || !Number.isFinite(latest)) continue
    const cutoff = startOfDay(anchorOf(period, now))
    let base: Bar | undefined
    for (const bar of bars) {
      if (bar.time >= cutoff) break
      base = bar
    }
    if (base && base.close > 0) result[period] = (latest / base.close - 1) * 100
  }
  return result
}
