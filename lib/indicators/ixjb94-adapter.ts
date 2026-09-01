// IxIndicatorsAdapter：唯一允许新增依赖 @ixjb94/indicators（zero-dep TS，100+ 指标）的包装层。
// 只在这一个文件里 import 该库——业务代码（catalog.ts / price-chart.tsx）只认下面导出的纯函数与
// IndicatorPoint[] 形状，换指标库只需要重写这个文件。
// 词汇见仓根 CONTEXT.md；本文件不引入 React，保持 vendor-agnostic（供 vitest node 环境测试）。
//
// @ixjb94/indicators 的原始输出不左侧补齐——例如 14 根收盘价喂 sma(period=5) 只返回 10 个值
// （前 4 根没有对齐的历史窗口）。图表需要输出与输入 K 线数组等长，才能按 index 对齐时间戳，
// 所以这里统一用 NaN 左侧补齐（IndicatorsSync 自带的 normalize2 就是干这个的），
// 由 catalog.ts 的 compute() 决定丢弃前导 NaN 还是原样画（NaN 在 lightweight-charts LineSeries 里
// 会被跳过渲染，天然表现为"这段还没有指标值"）。

import { IndicatorsSync } from '@ixjb94/indicators'

const ind = new IndicatorsSync()

/** 单点数值序列，与输入 K 线数组等长，前导不足窗口期的位置填 NaN。 */
export type IndicatorSeries = number[]

/** 左侧补 NaN 对齐到 targetLength（@ixjb94/indicators 原始输出普遍比输入短 period-1 个点）。 */
function pad(series: number[], targetLength: number): IndicatorSeries {
  const diff = targetLength - series.length
  if (diff <= 0) return series.slice(series.length - targetLength)
  return [...new Array(diff).fill(NaN), ...series]
}

/** 简单移动平均线（Simple Moving Average）。 */
export function calcSMA(closes: number[], period: number): IndicatorSeries {
  return pad(ind.sma(closes, period), closes.length)
}

/** 指数移动平均线（Exponential Moving Average）。 */
export function calcEMA(closes: number[], period: number): IndicatorSeries {
  return pad(ind.ema(closes, period), closes.length)
}

/** 相对强弱指标（Relative Strength Index），0-100。 */
export function calcRSI(closes: number[], period: number): IndicatorSeries {
  return pad(ind.rsi(closes, period), closes.length)
}

/** 平均真实波幅（Average True Range）。 */
export function calcATR(
  highs: number[],
  lows: number[],
  closes: number[],
  period: number,
): IndicatorSeries {
  return pad(ind.atr(highs, lows, closes, period), closes.length)
}

/** 变动率（Rate of Change）。 */
export function calcROC(closes: number[], period: number): IndicatorSeries {
  return pad(ind.roc(closes, period), closes.length)
}

export type MacdResult = {
  macd: IndicatorSeries
  signal: IndicatorSeries
  histogram: IndicatorSeries
}

/** MACD（Moving Average Convergence Divergence）：[macd, signal, hist] 三线。 */
export function calcMACD(
  closes: number[],
  shortPeriod: number,
  longPeriod: number,
  signalPeriod: number,
): MacdResult {
  const [macd, signal, histogram] = ind.macd(closes, shortPeriod, longPeriod, signalPeriod)
  return {
    macd: pad(macd, closes.length),
    signal: pad(signal, closes.length),
    histogram: pad(histogram, closes.length),
  }
}

export type BollResult = {
  lower: IndicatorSeries
  middle: IndicatorSeries
  upper: IndicatorSeries
}

/** 布林带（Bollinger Bands）：ixjb94 返回 [lower, middle, upper]。 */
export function calcBOLL(closes: number[], period: number, stddev: number): BollResult {
  const [lower, middle, upper] = ind.bbands(closes, period, stddev)
  return {
    lower: pad(lower, closes.length),
    middle: pad(middle, closes.length),
    upper: pad(upper, closes.length),
  }
}

/** 成交量加权平均价（滚动窗口 VWAP，非会话 VWAP——会话 VWAP 见 kd-feed OrderflowSummary.vwap）。 */
export function calcVWAP(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[],
  period: number,
): IndicatorSeries {
  return pad(ind.vwap(highs, lows, closes, volumes, period), closes.length)
}

/** 平均趋向指标（Average Directional Index）。 */
export function calcADX(highs: number[], lows: number[], period: number): IndicatorSeries {
  return pad(ind.adx(highs, lows, period), highs.length)
}

/** 顺势指标（Commodity Channel Index）。 */
export function calcCCI(
  highs: number[],
  lows: number[],
  closes: number[],
  period: number,
): IndicatorSeries {
  return pad(ind.cci(highs, lows, closes, period), closes.length)
}

/** 资金流量指标（Money Flow Index）。 */
export function calcMFI(
  highs: number[],
  lows: number[],
  closes: number[],
  volumes: number[],
  period: number,
): IndicatorSeries {
  return pad(ind.mfi(highs, lows, closes, volumes, period), closes.length)
}

/** 能量潮（On-Balance Volume）。 */
export function calcOBV(closes: number[], volumes: number[]): IndicatorSeries {
  return pad(ind.obv(closes, volumes), closes.length)
}

export type StochResult = {
  k: IndicatorSeries
  d: IndicatorSeries
}

/** 随机指标（Stochastic Oscillator）：ixjb94 返回 [K, D]。 */
export function calcStochastic(
  highs: number[],
  lows: number[],
  closes: number[],
  kPeriod: number,
  kSlow: number,
  dPeriod: number,
): StochResult {
  const [k, d] = ind.stoch(highs, lows, closes, kPeriod, kSlow, dPeriod)
  return {
    k: pad(k, closes.length),
    d: pad(d, closes.length),
  }
}

/** 成交量加权移动平均（Volume-Weighted Moving Average）。 */
export function calcVWMA(closes: number[], volumes: number[], period: number): IndicatorSeries {
  return pad(ind.vwma(closes, volumes, period), closes.length)
}

/** 加权移动平均（Weighted Moving Average）。 */
export function calcWMA(closes: number[], period: number): IndicatorSeries {
  return pad(ind.wma(closes, period), closes.length)
}
