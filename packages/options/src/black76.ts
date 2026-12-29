// SPDX-License-Identifier: AGPL-3.0-only
// Black-76：用远期价给欧式期权定价（#2448）。
// 模型的选法照 OpenAlgo（marketcalls/openalgo，AGPL-3.0，提交 31a37b7）的 services/option_greeks_service.py：
// Black-76，各到期日用合成期货作远期。它调的是 opengreeks 库，这里按公式用 TypeScript 写，没有搬它的代码；
// 公式是 Black (1976) "The pricing of commodity contracts" 的标准式。Vanna、Volga、Charm 它没有，这里补。
// 金样例在 options.test.ts，由独立的 Python 按同一公式算出并用差分核过（见 #2448 正文）。
import { allFinite, finiteOrNull } from './finite.ts'
import { normCdf, normPdf } from './normal.ts'
import type { Black76Input, Greeks, HigherGreeks, OptionKind, Result } from './types.ts'

/** 一年的天数：Theta 与 Charm 的「每天」按它折（加密 7×24，按日历日）。 */
export const DAYS_PER_YEAR = 365
/** 情景里波动率平移到非正时代用的值：公式里不能除以 0。依据：推导，0.01% 的年化波动率在任何市场都当作 0。 */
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

/** 价格与希腊值共用的输入检查：不合法的一律给 NaN，不按已到期或零波动率处理。波动率 0 是合法的极限。 */
function validInput({ forward, strike, years, rate, vol }: Black76Input): boolean {
  return (
    finitePositive(forward) &&
    finitePositive(strike) &&
    Number.isFinite(years) &&
    Number.isFinite(rate) &&
    Number.isFinite(vol) &&
    vol >= 0
  )
}

/**
 * 期权的理论价，计价货币、每一份标的。已到期（years ≤ 0）时是内在价值，未到期而波动率为 0 时是内在价值的折现值。
 * 包内用的原始值：输入不合法是 NaN，溢出是 Infinity。对外用 price。
 */
export function rawPrice(input: Black76Input): number {
  if (!validInput(input)) return Number.NaN
  const { forward, strike, years, rate, vol, kind } = input
  if (years <= 0) return intrinsic(forward, strike, kind)
  if (vol === 0) return Math.exp(-rate * years) * intrinsic(forward, strike, kind)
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

/**
 * 一阶希腊值与 Gamma。已到期时除 Delta 外都是 0。
 * 未到期而波动率为 0 时给 σ→0 的极限：Delta、Rho、Theta 来自折现内在价值；正好平值时 Vega 不为 0，Gamma 发散（Infinity）。
 * 包内用的原始值：输入不合法时各项是 NaN。对外用 greeks。
 */
export function rawGreeks(input: Black76Input): Greeks {
  if (!validInput(input)) return { delta: NaN, gamma: NaN, vega: NaN, theta: NaN, rho: NaN }
  const { forward, strike, years, rate, vol, kind } = input
  if (years <= 0) return { delta: expiredDelta(forward, strike, kind), gamma: 0, vega: 0, theta: 0, rho: 0 }
  if (vol === 0) {
    const df = Math.exp(-rate * years)
    const atMoney = forward === strike
    const value = rawPrice(input)
    return {
      delta: df * expiredDelta(forward, strike, kind),
      gamma: atMoney ? Number.POSITIVE_INFINITY : 0,
      vega: atMoney ? forward * df * normPdf(0) * Math.sqrt(years) : 0,
      theta: (rate * value) / DAYS_PER_YEAR,
      rho: -years * value,
    }
  }
  const { d1 } = d1d2(input)
  const df = Math.exp(-rate * years)
  const density = normPdf(d1)
  const value = rawPrice(input)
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

/** 期权的理论价；输入不合法或算不出有限值返回 null。 */
export const price = (input: Black76Input): number | null => finiteOrNull(rawPrice(input))

/** 一阶希腊值与 Gamma。输入不合法、或有一项发散（波动率 0 且正好平值时的 Gamma）返回 null。 */
export const greeks = (input: Black76Input): Greeks | null => allFinite(rawGreeks(input))

/** 二阶希腊值。已到期时都是 0；波动率为 0 时给 σ→0 的极限；输入不合法返回 null。 */
export const higherGreeks = (input: Black76Input): HigherGreeks | null => allFinite(rawHigherGreeks(input))

function rawHigherGreeks(input: Black76Input): HigherGreeks {
  if (!validInput(input)) return { vanna: NaN, volga: NaN, charm: NaN }
  const { forward, strike, years, rate, vol, kind } = input
  if (years <= 0) return { vanna: 0, volga: 0, charm: 0 }
  if (vol === 0) {
    const df = Math.exp(-rate * years)
    return {
      // 平值时 d2 = −σ√T/2，与分母的 σ 约掉后不为 0。
      vanna: forward === strike ? (df * normPdf(0) * Math.sqrt(years)) / 2 : 0,
      volga: 0,
      charm: (rate * df * expiredDelta(forward, strike, kind)) / DAYS_PER_YEAR,
    }
  }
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
  const finite = Number.isFinite(years) && Number.isFinite(rate) && Number.isFinite(target)
  if (!finitePositive(forward) || !finitePositive(strike) || !finite) {
    return { ok: false, reason: 'bad-input' }
  }
  if (!(years > 0)) return { ok: false, reason: 'expired' }
  const df = Math.exp(-rate * years)
  if (!finitePositive(df)) return { ok: false, reason: 'bad-input' }
  if (target <= df * intrinsic(forward, strike, kind)) return { ok: false, reason: 'below-intrinsic' }
  if (target >= df * (kind === 'call' ? forward : strike)) return { ok: false, reason: 'above-bound' }
  let [low, high]: [number, number] = [IV_RANGE[0], IV_RANGE[1]]
  if (!Number.isFinite(rawPrice({ ...input, vol: high }))) return { ok: false, reason: 'bad-input' }
  if (rawPrice({ ...input, vol: low }) > target) return { ok: false, reason: 'below-intrinsic' }
  if (rawPrice({ ...input, vol: high }) < target) return { ok: false, reason: 'above-bound' }
  for (let step = 0; step < IV_MAX_ITERATIONS; step++) {
    const middle = 0.5 * (low + high)
    if (rawPrice({ ...input, vol: middle }) > target) high = middle
    else low = middle
    if (high - low < IV_TOLERANCE) return { ok: true, value: 0.5 * (low + high) }
  }
  return { ok: false, reason: 'no-convergence' }
}

/**
 * 把计价货币（美元）的金额换成结算币种（币本位、反向期权用币结算）：除以远期价。
 * 远期价不是有限正数返回 null。
 * 这个包里别的函数一律按计价货币算；要币的口径，调用方显式调这个函数，界面上标明单位。
 */
export function toSettle(quoteAmount: number, forward: number): number | null {
  return finitePositive(forward) ? finiteOrNull(quoteAmount / forward) : null
}
