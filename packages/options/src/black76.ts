// SPDX-License-Identifier: AGPL-3.0-only
// Black-76：用远期价给欧式期权定价（#2448）。
// 模型的选法照 OpenAlgo（marketcalls/openalgo，AGPL-3.0，提交 31a37b7）的 services/option_greeks_service.py：
// Black-76，各到期日用合成期货作远期。它调的是 opengreeks 库，这里按公式用 TypeScript 写，没有搬它的代码；
// 公式是 Black (1976) "The pricing of commodity contracts" 的标准式。Vanna、Volga、Charm 它没有，这里补。
// 金样例在 options.test.ts，由独立的 Python 按同一公式算出并用差分核过（见 #2448 正文）。
import { normCdf, normPdf } from './normal.ts'
import type { Black76Input, Greeks, HigherGreeks, OptionKind, Result } from './types.ts'

/** 一年的天数：Theta 与 Charm 的「每天」按它折（加密 7×24，按日历日）。 */
export const DAYS_PER_YEAR = 365
/** 情景里波动率平移后的下限：再低公式里要除以 0。依据：推导，0.01% 的年化波动率在任何市场都当作 0。 */
export const MIN_VOL = 1e-4
/** 反解隐含波动率的搜索区间（年化，小数）。依据：推导，上界 1000% 远高于加密期权见过的报价。 */
export const IV_RANGE = [1e-6, 10] as const
/** 反解的收敛容差（波动率的区间宽度）。依据：推导，金样例对到 6 位小数，容差再小两个量级。 */
export const IV_TOLERANCE = 1e-8
/** 反解的迭代上限。依据：推导，二分法在 [1e-6, 10] 上 31 次到 1e-8，取三倍余量。 */
export const IV_MAX_ITERATIONS = 100

const finitePositive = (value: number): boolean => Number.isFinite(value) && value > 0

function intrinsic(forward: number, strike: number, kind: OptionKind): number {
  return Math.max(kind === 'call' ? forward - strike : strike - forward, 0)
}

function d1d2(input: Black76Input): { d1: number; d2: number; root: number } {
  const root = input.vol * Math.sqrt(input.years)
  const d1 = (Math.log(input.forward / input.strike) + 0.5 * root * root) / root
  return { d1, d2: d1 - root, root }
}

const live = (input: Black76Input): boolean => input.years > 0 && input.vol > 0

/** 期权的理论价，计价货币、每一份标的。已到期（years ≤ 0）或波动率为 0 时是内在价值的折现值。输入不合法返回 NaN。 */
export function price(input: Black76Input): number {
  const { forward, strike, years, rate, kind } = input
  if (!finitePositive(forward) || !finitePositive(strike) || !Number.isFinite(rate) || !Number.isFinite(input.vol)) {
    return Number.NaN
  }
  if (!live(input)) return Math.exp(-rate * Math.max(years, 0)) * intrinsic(forward, strike, kind)
  const { d1, d2 } = d1d2(input)
  const df = Math.exp(-rate * years)
  return kind === 'call'
    ? df * (forward * normCdf(d1) - strike * normCdf(d2))
    : df * (strike * normCdf(-d2) - forward * normCdf(-d1))
}

/** 已到期时的 Delta：实值是 ±1，虚值是 0，正好平值取 ±0.5。 */
function expiredDelta(forward: number, strike: number, kind: OptionKind): number {
  const sign = kind === 'call' ? 1 : -1
  if (forward === strike) return 0.5 * sign
  return (kind === 'call' ? forward > strike : forward < strike) ? sign : 0
}

/** 一阶希腊值与 Gamma。已到期时除 Delta 外都是 0。 */
export function greeks(input: Black76Input): Greeks {
  const { forward, strike, years, rate, vol, kind } = input
  if (!live(input)) {
    return { delta: expiredDelta(forward, strike, kind), gamma: 0, vega: 0, theta: 0, rho: 0 }
  }
  const { d1 } = d1d2(input)
  const df = Math.exp(-rate * years)
  const density = normPdf(d1)
  const value = price(input)
  const sqrtYears = Math.sqrt(years)
  return {
    delta: kind === 'call' ? df * normCdf(d1) : -df * normCdf(-d1),
    gamma: (df * density) / (forward * vol * sqrtYears),
    vega: forward * df * density * sqrtYears,
    // 价格对「到期年数减少」的导数，折成每天：−F·df·n(d1)·σ/(2√T) + r·价格。
    theta: ((-forward * df * density * vol) / (2 * sqrtYears) + rate * value) / DAYS_PER_YEAR,
    // 远期价不随利率变（Black-76 的口径），利率只进折现。
    rho: -years * value,
  }
}

/** 二阶希腊值。已到期时都是 0。 */
export function higherGreeks(input: Black76Input): HigherGreeks {
  if (!live(input)) return { vanna: 0, volga: 0, charm: 0 }
  const { forward, years, rate, vol, kind } = input
  const { d1, d2 } = d1d2(input)
  const df = Math.exp(-rate * years)
  const density = normPdf(d1)
  const vega = forward * df * density * Math.sqrt(years)
  const delta = kind === 'call' ? df * normCdf(d1) : -df * normCdf(-d1)
  return {
    vanna: (-df * density * d2) / vol,
    volga: (vega * d1 * d2) / vol,
    // ∂d1/∂T = −d2/(2T)，所以 ∂Delta/∂T = −df·n(d1)·d2/(2T) − r·Delta；过一天是它的相反数除以 365。
    charm: ((df * density * d2) / (2 * years) + rate * delta) / DAYS_PER_YEAR,
  }
}

/**
 * 由价格反解隐含波动率（二分法：价格对波动率单调增）。
 * 解不出返回原因，不返回 0、不返回搜索区间的端点。
 */
export function impliedVol(input: Omit<Black76Input, 'vol'> & { price: number }): Result<number> {
  const { forward, strike, years, rate, kind } = input
  const target = input.price
  if (!finitePositive(forward) || !finitePositive(strike) || !Number.isFinite(rate) || !Number.isFinite(target)) {
    return { ok: false, reason: 'bad-input' }
  }
  if (!(years > 0)) return { ok: false, reason: 'expired' }
  const df = Math.exp(-rate * years)
  if (target <= df * intrinsic(forward, strike, kind)) return { ok: false, reason: 'below-intrinsic' }
  if (target >= df * (kind === 'call' ? forward : strike)) return { ok: false, reason: 'above-bound' }
  let [low, high]: [number, number] = [IV_RANGE[0], IV_RANGE[1]]
  if (price({ ...input, vol: low }) > target) return { ok: false, reason: 'below-intrinsic' }
  if (price({ ...input, vol: high }) < target) return { ok: false, reason: 'above-bound' }
  for (let step = 0; step < IV_MAX_ITERATIONS; step++) {
    const middle = 0.5 * (low + high)
    if (price({ ...input, vol: middle }) > target) high = middle
    else low = middle
    if (high - low < IV_TOLERANCE) return { ok: true, value: 0.5 * (low + high) }
  }
  return { ok: false, reason: 'no-convergence' }
}

/**
 * 把计价货币（美元）的金额换成结算币种（币本位、反向期权用币结算）：除以远期价。
 * 这个包里别的函数一律按计价货币算；要币的口径，调用方显式调这个函数，界面上标明单位。
 */
export function toSettle(quoteAmount: number, forward: number): number {
  return quoteAmount / forward
}
