// SPDX-License-Identifier: AGPL-3.0-only
// 标准正态分布的密度与累积分布（#2448）。JavaScript 没有 erf，这里自己算到双精度附近：
// 金样例的价格要对到 1e-6（价格是几千），常见的 7 位近似式（Abramowitz–Stegun 7.1.26）不够。
// 做法：|x| 小用全正项级数 erf(x) = 2/√π · e^(−x²) · Σ 2ⁿ x^(2n+1) / (1·3·…·(2n+1))（没有相消），
// |x| 大用 erfc 的连分式（修正 Lentz 法）。两式都是数学手册里的标准式（Abramowitz & Stegun 7.1.6、7.1.14），没有搬谁的代码。

const SQRT_PI = Math.sqrt(Math.PI)
const SQRT_2 = Math.SQRT2
const SQRT_2PI = Math.sqrt(2 * Math.PI)
/** 级数与连分式的分界：级数在这以下不到 60 项收敛，连分式在这以上不到 40 步收敛。 */
const SERIES_LIMIT = 2.5

function erfSeries(x: number): number {
  let term = x
  let sum = x
  for (let n = 1; n < 200; n++) {
    term *= (2 * x * x) / (2 * n + 1)
    sum += term
    if (term < sum * 1e-17) break
  }
  return (2 / SQRT_PI) * Math.exp(-x * x) * sum
}

/** x > 0 时的 erfc(x)，连分式 e^(−x²)/√π · 1/(x + (1/2)/(x + 1/(x + (3/2)/(x + …))))。 */
function erfcFraction(x: number): number {
  const tiny = 1e-300
  let f = x
  let c = x
  let d = 0
  for (let n = 1; n < 200; n++) {
    const a = n / 2
    d = x + a * d
    if (d === 0) d = tiny
    c = x + a / c
    if (c === 0) c = tiny
    d = 1 / d
    const delta = c * d
    f *= delta
    if (Math.abs(delta - 1) < 1e-16) break
  }
  return Math.exp(-x * x) / (SQRT_PI * f)
}

/** 余误差函数。 */
export function erfc(x: number): number {
  if (Number.isNaN(x)) return Number.NaN
  const ax = Math.abs(x)
  const value = ax < SERIES_LIMIT ? 1 - erfSeries(ax) : erfcFraction(ax)
  return x >= 0 ? value : 2 - value
}

/** 标准正态的累积分布 N(x)。 */
export function normCdf(x: number): number {
  return 0.5 * erfc(-x / SQRT_2)
}

/** 标准正态的密度 n(x)。 */
export function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / SQRT_2PI
}
