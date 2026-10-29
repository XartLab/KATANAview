// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import type { Series, Source } from './types'

// 均线类的纯算法（不含界面文字）。指标定义（中文标题、参数、配色）在 registry.ts。
// 均线家族（#846）里对 ATAS 的行为，2026-10-24 读自其公开的 Technical/*.cs（AMA、AdaptiveRsiAverage、BWMA、BlockMA、MMed、
// SWWMA、SZMA、T3、TMA、ZLEMA），只核对取法与默认参数，代码自己写；与 ATAS 取法不同的地方在各函数注释与对齐表里写明。
// 经典公式出处：Kaufman 自适应均线（Kaufman 1995）、Tillson T3（Tillson 1998）。

const blank = (length: number): Series => new Array(length).fill(null)

export function source(bars: readonly Bar[], kind: Source): number[] {
  switch (kind) {
    case 'open':
      return bars.map((bar) => bar.open)
    case 'high':
      return bars.map((bar) => bar.high)
    case 'low':
      return bars.map((bar) => bar.low)
    case 'hl2':
      return bars.map((bar) => (bar.high + bar.low) / 2)
    case 'hlc3':
      return bars.map((bar) => (bar.high + bar.low + bar.close) / 3)
    case 'ohlc4':
      return bars.map((bar) => (bar.open + bar.high + bar.low + bar.close) / 4)
    default:
      return bars.map((bar) => bar.close)
  }
}

/** EMA 以第一个值起算（TradingView ta.ema 的做法）。 */
export function ema(values: readonly (number | null)[], length: number): Series {
  const alpha = 2 / (length + 1)
  const out: Series = []
  let previous: number | null = null
  for (const value of values) {
    if (value === null) {
      out.push(previous === null ? null : previous)
      continue
    }
    previous = previous === null ? value : alpha * value + (1 - alpha) * previous
    out.push(previous)
  }
  return out
}

/** Wilder 平滑（TradingView ta.rma）：前 length 个取简单平均做种子。 */
export function rma(values: readonly number[], length: number): Series {
  const out: Series = new Array(values.length).fill(null)
  let sum = 0
  let previous: number | null = null
  for (let index = 0; index < values.length; index++) {
    if (previous === null) {
      sum += values[index]
      if (index === length - 1) {
        previous = sum / length
        out[index] = previous
      }
      continue
    }
    previous = (previous * (length - 1) + values[index]) / length
    out[index] = previous
  }
  return out
}

/** 滑动窗口：窗口里的 length 个值交给 reduce；前 length−1 根为空，窗口里有空值的那根也为空。 */
function windowed(values: readonly (number | null)[], length: number, reduce: (window: number[]) => number | null) {
  const out = blank(values.length)
  for (let index = length - 1; index < values.length; index++) {
    const window = values.slice(index - length + 1, index + 1)
    if (window.some((value) => value === null)) continue
    out[index] = reduce(window as number[])
  }
  return out
}

const weighted = (window: number[], weights: readonly number[]) => {
  let sum = 0
  let total = 0
  window.forEach((value, k) => {
    sum += value * weights[k]
    total += weights[k]
  })
  return total === 0 ? null : sum / total
}

export const sma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => window.reduce((a, b) => a + b, 0) / length)

export const wma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) =>
    weighted(
      window,
      Array.from({ length }, (_, k) => k + 1),
    ),
  )

// TradingView 的均线类型（#674）：照 Pine v6 参考手册的 ta.vwma、ta.hma、ta.linreg 与内置指标 DEMA、TEMA 的公式（2026-10-26 读）。

/** 成交量加权均线（ta.vwma）：sma(值 × 量) / sma(量)；窗口里量全是 0 时为空。 */
function vwma(values: readonly (number | null)[], volumes: readonly number[], length: number): Series {
  const weighted = sma(
    values.map((value, index) => (value === null ? null : value * volumes[index])),
    length,
  )
  const volume = sma(volumes, length)
  return weighted.map((value, index) => (value === null || !volume[index] ? null : value / volume[index]!))
}

const combine = (series: readonly Series[], mix: (values: number[]) => number): Series =>
  series[0].map((_, index) => {
    const values = series.map((item) => item[index])
    return values.some((value) => value === null) ? null : mix(values as number[])
  })

/** 赫尔均线（ta.hma）：wma(2·wma(n/2) − wma(n), ⌊√n⌋)，n/2 向下取整。 */
const hma = (values: readonly (number | null)[], length: number) =>
  wma(
    combine([wma(values, Math.max(1, Math.floor(length / 2))), wma(values, length)], ([a, b]) => 2 * a - b),
    Math.max(1, Math.floor(Math.sqrt(length))),
  )

/** 双指数均线：2·e1 − e2，e2 = ema(e1)。 */
function dema(values: readonly (number | null)[], length: number): Series {
  const e1 = ema(values, length)
  return combine([e1, ema(e1, length)], ([a, b]) => 2 * a - b)
}

/** 三指数均线：3·e1 − 3·e2 + e3。 */
function tema(values: readonly (number | null)[], length: number): Series {
  const e1 = ema(values, length)
  const e2 = ema(e1, length)
  return combine([e1, e2, ema(e2, length)], ([a, b, c]) => 3 * a - 3 * b + c)
}

/** 最小二乘均线（ta.linreg，offset 0）：窗口里对下标做最小二乘直线，取它在最后一根上的值。 */
const lsma = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => {
    const meanX = (length - 1) / 2
    const meanY = window.reduce((a, b) => a + b, 0) / length
    let covariance = 0
    let variance = 0
    window.forEach((value, x) => {
      covariance += (x - meanX) * (value - meanY)
      variance += (x - meanX) ** 2
    })
    const slope = variance === 0 ? 0 : covariance / variance
    return meanY + slope * (length - 1 - meanX)
  })

/** 均线类型的 id（rma 是 TradingView 的「SMMA (RMA)」）。界面上的名字与各指标可选的子集在 ma-inputs.ts。 */
export type MaType = 'sma' | 'ema' | 'rma' | 'wma' | 'vwma' | 'hma' | 'dema' | 'tema' | 'lsma'

/**
 * 按类型算均线（布林中轨、MACD、RSI / CCI / 均线的平滑、均线通道都走这里）。开头的空值（RSI、MACD 这类还没起算的）跳过，
 * 从第一个有值的那根起算，所以 RMA 的种子、EMA 的起点都落在指标起算之后，跟 Pine 里对 na 的做法一样。不认识的类型按 SMA。
 */
export function movingAverage(
  type: unknown,
  values: readonly (number | null)[],
  length: number,
  volumes: readonly number[],
): Series {
  const start = values.findIndex((value) => value !== null)
  if (start < 0) return blank(values.length)
  const tail = values.slice(start)
  const compute = (): Series => {
    switch (type as MaType) {
      case 'ema':
        return ema(tail, length)
      case 'rma':
        return rma(tail as number[], length)
      case 'wma':
        return wma(tail, length)
      case 'vwma':
        return vwma(tail, volumes.slice(start), length)
      case 'hma':
        return hma(tail, length)
      case 'dema':
        return dema(tail, length)
      case 'tema':
        return tema(tail, length)
      case 'lsma':
        return lsma(tail, length)
      default:
        return sma(tail, length)
    }
  }
  return [...blank(start), ...compute()]
}

/** 总体标准差（ta.stdev 默认 biased）：窗口里有空值的那根为空。 */
export const stdev = (values: readonly (number | null)[], length: number) =>
  windowed(values, length, (window) => {
    const mean = window.reduce((a, b) => a + b, 0) / length
    return Math.sqrt(window.reduce((sum, value) => sum + (value - mean) ** 2, 0) / length)
  })

/**
 * 比尔威廉斯均线 = 单线 SMMA：r[i] = (1 − 1/n)·r[i−1] + v[i]/n，第一根取价格本身（ATAS BWMA 第一根不赋值、从 0 爬升，我们取价格）。
 * 这正好是系数 1/n 的 EMA（EMA 长度 2n−1），所以复用 ema。TradingView 的 rma 用前 n 根均值做种子，两者只在开头不同。
 */
export const smma = (values: readonly number[], length: number) => ema(values, 2 * length - 1)

/** 三角均线：SMA 再做 SMA，两层窗口合起来正好跨 length 根（奇数 (n+1)/2 两次，偶数 n/2 与 n/2+1，先短后长）。 */
export const trima = (values: readonly (number | null)[], length: number) =>
  sma(sma(values, Math.ceil(length / 2)), Math.floor(length / 2) + 1)

/** 零滞后 EMA（ATAS ZLEMA）：滞后 ceil((n−1)/2) 根，去滞后价 2·v − src[i−lag]（开头取第一根），再做 EMA(n)。 */
export function zlema(values: readonly number[], length: number): Series {
  const lag = Math.ceil((length - 1) / 2)
  return ema(
    values.map((value, index) => 2 * value - values[Math.max(0, index - lag)]),
    length,
  )
}

/** Tillson T3：六层 EMA，按体积因子 v 组合 −v³·e6 + 3v²(1+v)·e5 − 3v(1+v)²·e4 + (1+v)³·e3（ATAS T3 同式）。 */
export function t3(values: readonly number[], length: number, factor: number): Series {
  const v = factor
  const c1 = -(v ** 3)
  const c2 = 3 * v ** 2 + 3 * v ** 3
  const c3 = -6 * v ** 2 - 3 * v - 3 * v ** 3
  const c4 = 1 + 3 * v + v ** 3 + 3 * v ** 2
  const layers: Series[] = [ema(values, length)]
  for (let k = 1; k < 6; k++) layers.push(ema(layers[k - 1], length))
  return values.map((_, index) => {
    const [, , e3, e4, e5, e6] = layers.map((item) => item[index])
    return e3 === null || e4 === null || e5 === null || e6 === null ? null : c1 * e6 + c2 * e5 + c3 * e4 + c4 * e3
  })
}

/**
 * Kaufman 自适应均线（ATAS AMA 的取法）：效率比 ER = |净变化| / 路程；系数 (ER·(快 − 慢) + 慢)²，快 = 2/(fast+1)，慢 = 2/(slow+1)。
 * 第 length 根起有值，种子是前一根价格。
 */
export function kaufman(values: readonly number[], length: number, fast: number, slow: number): Series {
  const out = blank(values.length)
  const fastAlpha = 2 / (fast + 1)
  const slowAlpha = 2 / (slow + 1)
  let previous = values[length - 1]
  for (let index = length; index < values.length; index++) {
    let path = 0
    for (let k = index - length + 1; k <= index; k++) path += Math.abs(values[k] - values[k - 1])
    const ratio = path === 0 ? 0 : Math.abs(values[index] - values[index - length]) / path
    const alpha = (ratio * (fastAlpha - slowAlpha) + slowAlpha) ** 2
    previous = previous + alpha * (values[index] - previous)
    out[index] = previous
  }
  return out
}

/** Wilder RSI（前 length 根没有值）。 */
function wilderRsi(values: readonly number[], length: number): Series {
  const gain = values.map((value, index) => (index === 0 ? 0 : Math.max(value - values[index - 1], 0)))
  const loss = values.map((value, index) => (index === 0 ? 0 : Math.max(values[index - 1] - value, 0)))
  const up = rma(gain.slice(1), length)
  const down = rma(loss.slice(1), length)
  return [
    null,
    ...up.map((value, index) =>
      value === null || down[index] === null ? null : down[index] === 0 ? 100 : 100 - 100 / (1 + value / down[index]!),
    ),
  ]
}

/**
 * 自适应 RSI 均线（ATAS AdaptiveRsiAverage 的取法）：价格先 EMA(priceSmooth)，对它算 RSI(rsiLength) 再 EMA(rsiSmooth)，
 * 系数 = 2·scale·|RSI/100 − 0.5|；前 rsiLength+1 根取平滑后的价格，之后 prev + 系数·(价格 − prev)。smooth 为 0 表示不平滑。
 */
export function adaptiveRsi(
  values: readonly number[],
  rsiLength: number,
  rsiSmooth: number,
  priceSmooth: number,
  scale: number,
): Series {
  const price = priceSmooth > 0 ? (ema(values, priceSmooth) as number[]) : [...values]
  const rawRsi = wilderRsi(price, rsiLength)
  const rsi = rsiSmooth > 0 ? ema(rawRsi, rsiSmooth) : rawRsi
  const out: Series = []
  price.forEach((value, index) => {
    const r = rsi[index]
    if (index <= rsiLength || r === null) {
      out.push(value)
      return
    }
    out.push(out[index - 1]! + (value - out[index - 1]!) * 2 * scale * Math.abs(r / 100 - 0.5))
  })
  return out
}

/**
 * 分块均线（ATAS BlockMA）：按 ATR（Wilder，ATAS 的 ATR 平滑法待核对）定箱高 = 倍数·ATR；价格破箱才移动——
 * 最高价高过箱顶，箱顶抬到最高价、箱底落在箱顶下一个箱高；最低价低于箱底（且最高价未破顶），箱底压到最低价、箱顶在其上一个箱高；
 * 其余不动。mid 是箱的中线。第 period 根起有值（那一根箱顶取最高价）。
 */
export function blockBox(bars: readonly Bar[], period: number, multiplier: number) {
  const range = bars.map((bar, index) => {
    const previous = bars[index - 1]
    return previous
      ? Math.max(bar.high - bar.low, Math.abs(bar.high - previous.close), Math.abs(bar.low - previous.close))
      : bar.high - bar.low
  })
  const atr = rma(range, period)
  const top = blank(bars.length)
  const bottom = blank(bars.length)
  const mid = blank(bars.length)
  let t = 0
  let b = 0
  let m = 0
  for (let index = period; index < bars.length; index++) {
    const box = (multiplier * (atr[index] ?? 0)) / 2
    const { high, low } = bars[index]
    if (high > t) {
      t = high
      b = t - 2 * box
      m = t - box
    } else if (low < b) {
      t = low + 2 * box
      b = low
      m = b + box
    }
    top[index] = t
    bottom[index] = b
    mid[index] = m
  }
  return { top, bottom, mid }
}

/**
 * 移动中位数，逐点照 ATAS MMed 的下标取法：窗口是最近 period+1 根（开头不足时用已有的），排序后
 * 开头（不足 period+1 根）：奇数根取正中，偶数根取中间两个的平均；之后：period 为奇数取下标 ⌊period/2⌋ 的一个，偶数取下标 period/2−1 与 period/2 两个的平均。
 */
export function movingMedian(values: readonly number[], period: number): Series {
  return values.map((_, index) => {
    const sorted = values.slice(Math.max(0, index - period), index + 1).sort((a, b) => a - b)
    if (index < period) {
      const count = index + 1
      const half = count >> 1
      return count % 2 ? sorted[half] : (sorted[half] + sorted[half - 1]) / 2
    }
    const half = period >> 1
    return period % 2 ? sorted[half] : (sorted[half] + sorted[half - 1]) / 2
  })
}

/**
 * 跳零简单均线（ATAS SZMA）：窗口是最近 period+1 根（开头不足用已有的），只对不等于 0 的值求平均；
 * 窗口里全是 0 时 ATAS 输出 0，这里输出空（0 会把价格轴拉到 0）。
 */
export const skipZerosSma = (values: readonly number[], period: number): Series =>
  values.map((_, index) => {
    const live = values.slice(Math.max(0, index - period), index + 1).filter((value) => value !== 0)
    return live.length === 0 ? null : live.reduce((a, b) => a + b, 0) / live.length
  })

const SINE_WEIGHTS = [1, 2, 3, 4, 5].map((k) => Math.sin((k * Math.PI) / 6))

/** 正弦加权均线（ATAS SWWMA）：固定取前 5 根（不含当根），权重 sin(iπ/6)，i = 1 是最近一根；前 5 根输出价格本身。 */
export const sineWeighted = (values: readonly number[]): Series => {
  const total = SINE_WEIGHTS.reduce((a, b) => a + b, 0)
  return values.map((value, index) =>
    index < 5 ? value : SINE_WEIGHTS.reduce((sum, weight, k) => sum + weight * values[index - 1 - k], 0) / total,
  )
}

/** 汉明窗加权：权重 0.54 − 0.46·cos(2πk/(length−1))（TradingView 的权重取法待核对）。 */
export const hammingWeighted = (values: readonly (number | null)[], length: number) => {
  const weights = Array.from({ length }, (_, k) => 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / Math.max(length - 1, 1)))
  return windowed(values, length, (window) => weighted(window, weights))
}
