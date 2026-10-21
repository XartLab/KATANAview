// SPDX-License-Identifier: AGPL-3.0-only
// 分析组件的纯计算（决策记录 0011）：不碰网络、时钟、存储，输入都是参数、结果都是返回值，跟 OpenAlgo 的
// services/risk 一样（2026-10-09 读自其源码）。算不出来（数据不够、分母为零）返回 null，不拿 0 冒充。
// 金样例在 calc.vectors.json：以后后端算同样的东西，用同一份样例对齐。

/** 简单收益：rᵢ = pᵢ / pᵢ₋₁ − 1；前一个价不是正数的那一段跳过。 */
export function simpleReturns(prices: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < prices.length; i++) if (prices[i - 1] > 0) out.push(prices[i] / prices[i - 1] - 1)
  return out
}

/** 对数收益：rᵢ = ln(pᵢ / pᵢ₋₁)；有非正数的那一段跳过。 */
export function logReturns(prices: readonly number[]): number[] {
  const out: number[] = []
  for (let i = 1; i < prices.length; i++)
    if (prices[i - 1] > 0 && prices[i] > 0) out.push(Math.log(prices[i] / prices[i - 1]))
  return out
}

export function mean(values: readonly number[]): number | null {
  if (!values.length) return null
  let sum = 0
  for (const value of values) sum += value
  return sum / values.length
}

/** 样本标准差（除以 n − 1，同 pandas 的 std、empyrical 的 annual_volatility）；少于 2 个是 null。 */
export function stdev(values: readonly number[]): number | null {
  if (values.length < 2) return null
  const m = mean(values)!
  let sum = 0
  for (const value of values) sum += (value - m) ** 2
  return Math.sqrt(sum / (values.length - 1))
}

/** 波动：收益的样本标准差；给了一年有几期就年化（乘 √期数，同 empyrical）。 */
export function volatility(returns: readonly number[], periodsPerYear?: number): number | null {
  const sd = stdev(returns)
  if (sd === null) return null
  return periodsPerYear ? sd * Math.sqrt(periodsPerYear) : sd
}

/** 最大回撤：价格从此前最高点跌下去最深的那一次，负数（−0.2 是跌了 20%）；没跌过是 0，没有价格是 null。 */
export function maxDrawdown(prices: readonly number[]): number | null {
  if (!prices.length) return null
  let peak = -Infinity
  let worst = 0
  for (const price of prices) {
    if (price > peak) peak = price
    if (peak > 0) worst = Math.min(worst, price / peak - 1)
  }
  return worst
}

/** 皮尔逊相关：两列按末尾对齐（取较短的长度）；少于 2 个、任一列没有波动是 null。 */
export function correlation(a: readonly number[], b: readonly number[]): number | null {
  const n = Math.min(a.length, b.length)
  if (n < 2) return null
  const x = a.slice(a.length - n)
  const y = b.slice(b.length - n)
  const mx = mean(x)!
  const my = mean(y)!
  let cov = 0
  let vx = 0
  let vy = 0
  for (let i = 0; i < n; i++) {
    cov += (x[i] - mx) * (y[i] - my)
    vx += (x[i] - mx) ** 2
    vy += (y[i] - my) ** 2
  }
  return vx > 0 && vy > 0 ? cov / Math.sqrt(vx * vy) : null
}

export type Bin = { from: number; to: number; count: number }

/** 等宽分组：最小到最大分成 bins 格，最后一格含最大值；全都一样时只有一格。 */
export function histogram(values: readonly number[], bins: number): Bin[] {
  const finite = values.filter(Number.isFinite)
  if (!finite.length || bins < 1) return []
  const lo = Math.min(...finite)
  const hi = Math.max(...finite)
  if (lo === hi) return [{ from: lo, to: hi, count: finite.length }]
  const count = Math.floor(bins)
  const width = (hi - lo) / count
  const out: Bin[] = Array.from({ length: count }, (_, i) => ({
    from: lo + i * width,
    to: i === count - 1 ? hi : lo + (i + 1) * width,
    count: 0,
  }))
  for (const value of finite) out[Math.min(count - 1, Math.floor((value - lo) / width))].count++
  return out
}
