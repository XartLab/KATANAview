// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '../model/types'
import { ema, sma } from './moving-averages'
import type { Series } from './types'

// 随机类指标的纯算法（不含界面文字）。指标定义（中文标题、参数、配色）在 registry.ts。
// 随机类（#847）对 ATAS 的行为，2026-10-24 读自其公开的 Technical/*.cs（KdFast、KdSlow、KDJ、DoubleStochastic、
// DoubleStochasticBressert、StochasticDiNapoli、StohasticPercentile、StochasticMomentum），只核对取法与默认参数，代码自己写。
// 和 ATAS 统一的一处不同：ATAS 的 Highest / Lowest / SMA 在开头用不满一个周期的窗口算，我们开头不足一个周期的那几根留空
// （跟 @ixjb94/indicators 的 stoch、smi 一样），之后逐点一致。KDJ 的 J = 3K − 2D 也是通达信的公式。

const blank = (length: number): Series => new Array(length).fill(null)

/** 满窗口的滚动极值：前 length−1 根、窗口里有空值的那根为空。 */
function rolling(values: readonly (number | null)[], length: number, pick: (a: number, b: number) => number): Series {
  const out = blank(values.length)
  for (let index = length - 1; index < values.length; index++) {
    let value: number | null = null
    for (let k = index - length + 1; k <= index; k++) {
      const item = values[k]
      if (item === null) {
        value = null
        break
      }
      value = value === null ? item : pick(value, item)
    }
    out[index] = value
  }
  return out
}

const highest = (values: readonly (number | null)[], length: number) => rolling(values, length, Math.max)
const lowest = (values: readonly (number | null)[], length: number) => rolling(values, length, Math.min)

/** 值在 [最低, 最高] 里的位置 ×100；最高等于最低时取 flat。 */
function position(values: Series, high: Series, low: Series, flat: (value: number, low: number) => number): Series {
  return values.map((value, index) => {
    const top = high[index]
    const bottom = low[index]
    if (value === null || top === null || bottom === null) return null
    return top === bottom ? flat(value, bottom) : (100 * (value - bottom)) / (top - bottom)
  })
}

const combine = (a: Series, b: Series, f: (a: number, b: number) => number): Series =>
  a.map((value, index) => (value === null || b[index] === null ? null : f(value, b[index]!)))

/** 原始 %K：收盘在 length 根最高最低之间的位置；区间为 0 时取 100（ATAS KdFast）。 */
export function rawK(bars: readonly Bar[], length: number): Series {
  return position(
    bars.map((bar) => bar.close),
    highest(
      bars.map((bar) => bar.high),
      length,
    ),
    lowest(
      bars.map((bar) => bar.low),
      length,
    ),
    () => 100,
  )
}

/** 快速 KD（ATAS KdFast）：K = 原始 %K，D = SMA(K, d)。 */
export function kdFast(bars: readonly Bar[], kLength: number, dLength: number) {
  const k = rawK(bars, kLength)
  return { k, d: sma(k, dLength) }
}

/** 慢速 KD（ATAS KdSlow）：K = SMA(快 K, d)，D = SMA(快 D, slow)。 */
export function kdSlow(bars: readonly Bar[], kLength: number, dLength: number, slowLength: number) {
  const fast = kdFast(bars, kLength, dLength)
  return { k: sma(fast.k, dLength), d: sma(fast.d, slowLength) }
}

/** KDJ（ATAS KDJ）：K、D 取慢速 KD，J = 3K − 2D。 */
export function kdj(bars: readonly Bar[], kLength: number, dLength: number, slowLength: number) {
  const { k, d } = kdSlow(bars, kLength, dLength, slowLength)
  return { k, d, j: combine(k, d, (a, b) => 3 * a - 2 * b) }
}

/**
 * 双随机（ATAS DoubleStochastic）：原始 %K 做 EMA(smoothing)，对它在 length 根里的最高最低再算一次随机，再做 EMA(smoothing)。
 * 区间为 0 时 ATAS 取 100·(值 − 最低)，此时值就是最低，所以是 0。
 */
export function doubleStochastic(bars: readonly Bar[], length: number, smoothing: number): Series {
  const flat = (value: number, low: number) => 100 * (value - low)
  const first = ema(
    position(
      bars.map((bar) => bar.close),
      highest(
        bars.map((bar) => bar.high),
        length,
      ),
      lowest(
        bars.map((bar) => bar.low),
        length,
      ),
      flat,
    ),
    smoothing,
  )
  return ema(position(first, highest(first, length), lowest(first, length), flat), smoothing)
}

/** 布氏双随机（ATAS DoubleStochasticBressert）：双随机再做一次 EMA(smooth)。 */
export const doubleStochasticBressert = (bars: readonly Bar[], length: number, smoothing: number, smooth: number) =>
  ema(doubleStochastic(bars, length, smoothing), smooth)

/**
 * 迪纳波利优选随机（ATAS StochasticDiNapoli）：快线 = EMA(原始 %K, d)；
 * 慢线 = 上一根慢速 KD 的 D + (这根快 D − 上一根慢速 KD 的 D) / slow。照 ATAS 取的是慢速 KD 的 D，不是慢线自己的上一根。
 */
export function stochasticDiNapoli(bars: readonly Bar[], kLength: number, dLength: number, slowLength: number) {
  const fast = kdFast(bars, kLength, dLength)
  const slowD = sma(fast.d, slowLength)
  const slow = fast.d.map((value, index) => {
    const previous = index > 0 ? slowD[index - 1] : null
    return value === null || previous === null ? null : previous + (value - previous) / slowLength
  })
  return { fast: ema(fast.k, dLength), slow }
}

/**
 * 百分位随机（ATAS StohasticPercentile）：这根值在最近 length 个值里的名次（比它小的个数）×100/(length−1)，
 * 再做 SMA(smoothing)，最小取 0.000001。
 */
export function stochasticPercentile(values: readonly number[], length: number, smoothing: number): Series {
  const rank = blank(values.length)
  for (let index = length - 1; index < values.length; index++) {
    let below = 0
    for (let k = index - length + 1; k <= index; k++) if (values[k] < values[index]) below++
    rank[index] = (100 * below) / (length - 1)
  }
  return sma(rank, smoothing).map((value) => (value === null ? null : Math.max(0.000001, value)))
}

/**
 * 随机动量指数 SMI（ATAS StochasticMomentum，Blau）：收盘离 length 根中点的距离与区间各做两次 EMA(d)，
 * SMI = 200 · 距离 / 区间。最后的 EMA 平滑在 registry 里做。区间为 0 时为空。
 */
export function stochasticMomentum(bars: readonly Bar[], kLength: number, dLength: number): Series {
  const high = highest(
    bars.map((bar) => bar.high),
    kLength,
  )
  const low = lowest(
    bars.map((bar) => bar.low),
    kLength,
  )
  const range = combine(high, low, (a, b) => a - b)
  const distance = bars.map((bar, index) =>
    high[index] === null || low[index] === null ? null : bar.close - (high[index]! + low[index]!) / 2,
  )
  return combine(ema(ema(distance, dLength), dLength), ema(ema(range, dLength), dLength), (a, b) => (200 * a) / b).map(
    (value) => (value !== null && Number.isFinite(value) ? value : null),
  )
}
