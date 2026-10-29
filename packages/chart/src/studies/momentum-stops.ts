// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { ema, rma } from './moving-averages'
import type { Series } from './types'

// 吊灯止损、价格动量振荡、线性回归通道的纯算法（不含界面文字）。指标定义（中文标题、参数、配色）在 registry.ts。
// 取法照 TradingView 帮助中心各指标页，2026-10-26 读自
// https://www.tradingview.com/support/solutions/43000773013-chandelier-exit/
// https://www.tradingview.com/support/solutions/43000773010-price-momentum-oscillator-pmo/
// https://www.tradingview.com/support/solutions/43000644936-linear-regression/
// 这些页只写公式与参数名，没写默认值；默认值取各指标的经典值，在 registry.ts 与对齐表里标「待核对」。

const blank = (length: number): Series => new Array(length).fill(null)

/** 真实波幅（第一根取高 − 低），Wilder 平滑，同 TradingView ta.atr。 */
export function atr(bars: readonly Bar[], length: number): Series {
  const tr = bars.map((bar, index) => {
    const previous = bars[index - 1]
    return previous
      ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
      : bar.high - bar.low
  })
  return rma(tr, length)
}

/**
 * 吊灯止损（Le Beau / Elder）：多头离场线 = length 根最高价 − ATR × 倍数，空头离场线 = length 根最低价 + ATR × 倍数。
 * 页面写的是两条随最高最低价与波动自由伸缩的线，没有棘轮（只升不降），所以这里也不做。
 */
export function chandelierExit(bars: readonly Bar[], length: number, atrLength: number, multiplier: number) {
  const range = atr(bars, atrLength)
  const long = blank(bars.length)
  const short = blank(bars.length)
  for (let index = length - 1; index < bars.length; index++) {
    const value = range[index]
    if (value === null) continue
    let high = -Infinity
    let low = Infinity
    for (let k = index - length + 1; k <= index; k++) {
      high = Math.max(high, bars[k].high)
      low = Math.min(low, bars[k].low)
    }
    long[index] = high - value * multiplier
    short[index] = low + value * multiplier
  }
  return { long, short }
}

/** 系数 2 / length 的指数平滑（PMO 的「自定义平滑」，不是 2 / (length + 1)），以第一个值起算。 */
function customEma(values: readonly (number | null)[], length: number): Series {
  const alpha = 2 / length
  let previous: number | null = null
  return values.map((value) => {
    if (value === null) return null
    previous = previous === null ? value : previous + alpha * (value - previous)
    return previous
  })
}

/**
 * 价格动量振荡 PMO（Swenlin，DecisionPoint）：一根 ROC（涨跌百分比）做 2/length1 平滑，×10，再做 2/length2 平滑；
 * 信号线是 PMO 的普通 EMA。两层平滑都以第一个 ROC 起算（页面没写种子，起算值只影响开头一小段）。
 */
export function pmo(values: readonly number[], length1: number, length2: number, signalLength: number) {
  const roc: Series = values.map((value, index) =>
    index === 0 || values[index - 1] === 0 ? null : 100 * (value / values[index - 1] - 1),
  )
  const line = customEma(
    customEma(roc, length1).map((value) => (value === null ? null : value * 10)),
    length2,
  )
  return { pmo: line, signal: ema(line, signalLength) }
}

/**
 * 线性回归通道：对最近 count 根的 source 做最小二乘直线，中线是直线，上下轨 = 中线 ± 偏差倍数 × 残差标准差（除以 count）。
 * TradingView 的这个指标只在最近 count 根上画一段直线，所以更早的根为空。K 线不足 count 根时用全部。
 */
export function linearRegressionChannel(values: readonly number[], count: number, upper: number, lower: number) {
  const middle = blank(values.length)
  const top = blank(values.length)
  const bottom = blank(values.length)
  const size = Math.min(count, values.length)
  if (size < 2) return { middle, upper: top, lower: bottom }
  const start = values.length - size
  let sumX = 0
  let sumY = 0
  let sumXY = 0
  let sumXX = 0
  for (let k = 0; k < size; k++) {
    const y = values[start + k]
    sumX += k
    sumY += y
    sumXY += k * y
    sumXX += k * k
  }
  const slope = (size * sumXY - sumX * sumY) / (size * sumXX - sumX * sumX)
  const intercept = (sumY - slope * sumX) / size
  let squares = 0
  for (let k = 0; k < size; k++) squares += (values[start + k] - (intercept + slope * k)) ** 2
  const deviation = Math.sqrt(squares / size)
  for (let k = 0; k < size; k++) {
    const fit = intercept + slope * k
    middle[start + k] = fit
    top[start + k] = fit + upper * deviation
    bottom[start + k] = fit - lower * deviation
  }
  return { middle, upper: top, lower: bottom }
}
