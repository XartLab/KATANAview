// SPDX-License-Identifier: AGPL-3.0-only
// 多腿仓位的价值、盈亏、合计希腊值、到期盈亏的形状与情景网格（#2448，给 #2450 的仓位构建器用）。
// 信息结构参照 OpenAlgo（AGPL-3.0，提交 31a37b7）frontend/src/components/strategy-builder/ 的收益图与盈亏平衡点，
// 它只有单一维度的模拟；现价 × 波动率的二维网格照专业工具的做法补（Deribit 组合保证金的风险矩阵也是这两个轴，
// 出处见 #2448，原文待核对）。这里没有搬它的代码。
import { MIN_VOL, rawGreeks, rawPrice } from './black76.ts'
import { add, div, exact, type Exact, mul, sign, sub, toNumber } from './exact.ts'
import { allFinite, finiteOrNull } from './finite.ts'
import type { Leg, PositionGreeks, Result, Scenario } from './types.ts'

type OptionLeg = Extract<Leg, { type: 'option' }>

const size = (leg: Leg): number => leg.side * leg.quantity * leg.multiplier

/** 只有平移把合法的波动率推到非正时才代用 MIN_VOL；仍为正的照原值，腿自己的波动率无效时给 NaN。 */
function shiftedVol(vol: number, shift: number): number {
  if (!(vol >= 0)) return Number.NaN
  const shifted = vol + shift
  return shifted <= 0 ? MIN_VOL : shifted
}

function optionInput(leg: OptionLeg, scenario: Scenario) {
  return {
    forward: scenario.spot * leg.forwardRatio,
    strike: leg.strike,
    years: leg.years - (scenario.yearsForward ?? 0),
    rate: scenario.rate,
    // 越界情景的契约声明在 types.ts 的 Scenario.volShift。
    vol: shiftedVol(leg.vol, scenario.volShift ?? 0),
    kind: leg.kind,
  }
}

/** 一条腿在情景下每一份标的的价值，计价货币。 */
function unitValue(leg: Leg, scenario: Scenario): number {
  return leg.type === 'linear' ? scenario.spot : rawPrice(optionInput(leg, scenario))
}

/** 仓位在情景下相对开仓价的盈亏，计价货币。有一条腿算不出来返回 null。 */
export function positionPnl(legs: readonly Leg[], scenario: Scenario): number | null {
  return finiteOrNull(rawPnl(legs, scenario))
}

function rawPnl(legs: readonly Leg[], scenario: Scenario): number {
  let total = 0
  for (const leg of legs) total += size(leg) * (unitValue(leg, scenario) - leg.entryPrice)
  return total
}

/** 仓位在情景下的合计希腊值（每腿 × 数量 × 乘数 × 方向）。线性腿的 Delta 是 1，其余为 0。算不出来返回 null。 */
export function positionGreeks(legs: readonly Leg[], scenario: Scenario): PositionGreeks | null {
  const total: PositionGreeks = { delta: 0, gamma: 0, vega: 0, theta: 0 }
  for (const leg of legs) {
    const scale = size(leg)
    if (leg.type === 'linear') {
      total.delta += scale
      continue
    }
    const ratio = leg.forwardRatio
    const value = rawGreeks(optionInput(leg, scenario))
    // 包里的 Delta、Gamma 是对远期价的导数；合计按现价报，远期价 = 现价 × 比例，所以各乘一次、两次比例。
    total.delta += scale * value.delta * ratio
    total.gamma += scale * value.gamma * ratio * ratio
    total.vega += scale * value.vega
    total.theta += scale * value.theta
  }
  return allFinite(total)
}

/** 仓位里最近的一个期权到期日（年数）；没有期权腿、或有一条期权腿的到期年数不是有限数返回 null。 */
export function nearestExpiry(legs: readonly Leg[]): number | null {
  let nearest: number | null = null
  for (const leg of legs) {
    if (leg.type !== 'option') continue
    if (!Number.isFinite(leg.years)) return null
    if (nearest === null || leg.years < nearest) nearest = leg.years
  }
  return nearest
}

/** 到期盈亏的形状。只对「期权腿都在同一天到期」的仓位有定义：这时它是现价的分段线性函数。 */
export type ExpiryProfile = {
  /** 到期盈亏为 0 的现价，从小到大。 */
  breakevens: number[]
  /** 最大盈利；向上无界写 'unbounded'。 */
  maxProfit: number | 'unbounded'
  /** 最大亏损（负数或 0）；无界写 'unbounded'。 */
  maxLoss: number | 'unbounded'
}

/**
 * 到期盈亏的盈亏平衡点、最大盈利与最大亏损。
 * 到期盈亏只在各行权价处拐弯，是现价的分段直线，只有加减乘（拐点与过零点各一次除）：按输入的十进制写法精确算（exact.ts），
 * 是否打平就是精确等于零，最后才转回 number。在现价 0、各拐点处取值，最高拐点之上按尾部斜率外推。
 * 期权腿不止一个到期日时返回 mixed-expiries（那时「到期盈亏」还依赖剩下那些腿的波动率，不是一条固定的折线）。
 * 某条腿算不出价值（远期价比例、行权价等无效）或结果超出 number 的范围时返回 bad-input。
 */
export function expiryProfile(legs: readonly Leg[], rate = 0): Result<ExpiryProfile> {
  const bad = { ok: false, reason: 'bad-input' } as const
  const expiries = new Set<number>()
  for (const leg of legs) if (leg.type === 'option') expiries.add(leg.years)
  if (expiries.size > 1) return { ok: false, reason: 'mixed-expiries' }
  const yearsForward = expiries.size === 1 ? [...expiries][0] : 0
  // 哪些输入算无效跟逐点估值同一套：在现价 1 处估得出来、各项是有限数。
  for (const leg of legs) {
    const parts = [leg.side, leg.quantity, leg.multiplier, leg.entryPrice]
    if (leg.type === 'option') parts.push(leg.strike, leg.forwardRatio)
    if (!parts.every(Number.isFinite) || !Number.isFinite(unitValue(leg, { spot: 1, rate, yearsForward }))) return bad
  }
  const terms = legs.map((leg) => {
    const held = mul(mul(exact(leg.side), exact(leg.quantity)), exact(leg.multiplier))
    const entry = exact(leg.entryPrice)
    if (leg.type === 'linear') return { held, entry, option: null }
    return { held, entry, option: { kind: leg.kind, strike: exact(leg.strike), ratio: exact(leg.forwardRatio) } }
  })
  const zero = exact(0)
  const at = (spot: Exact): Exact =>
    terms.reduce((total, { held, entry, option }) => {
      let value = spot
      if (option) {
        const forward = mul(spot, option.ratio)
        const intrinsic = option.kind === 'call' ? sub(forward, option.strike) : sub(option.strike, forward)
        value = sign(intrinsic) > 0 ? intrinsic : zero
      }
      return add(total, mul(held, sub(value, entry)))
    }, zero)
  // 到期时用的是远期价对行权价；换成现价，拐点在 行权价 ÷ 比例。
  const kinks = terms
    .flatMap(({ option }) => (option ? [div(option.strike, option.ratio)] : []))
    .sort((a, b) => sign(sub(a, b)))
    .filter((kink, i, all) => i === 0 || sign(sub(kink, all[i - 1]!)) !== 0)
  const xs = [zero, ...kinks]
  const ys = xs.map(at)
  // 最高拐点之上的斜率直接由腿的构成得出（线性腿 1、看涨是比例、看跌 0）。
  const slope = terms.reduce((total, { held, option }) => {
    if (option?.kind === 'put') return total
    return add(total, option ? mul(held, option.ratio) : held)
  }, zero)

  const crossings: Exact[] = []
  for (let i = 0; i < xs.length; i++) {
    const [x, y] = [xs[i]!, ys[i]!]
    // 一段全是 0 时只记它的起点。
    if (sign(y) === 0 && (i === 0 || sign(ys[i - 1]!) !== 0)) crossings.push(x)
    const next = ys[i + 1]
    if (next && sign(y) * sign(next) < 0) crossings.push(sub(x, div(mul(y, sub(xs[i + 1]!, x)), sub(next, y))))
  }
  const last = ys.at(-1)!
  if (sign(last) * sign(slope) < 0) crossings.push(sub(xs.at(-1)!, div(last, slope)))

  // 先按精确值挑极值，只转交出去的数：别的拐点太小、转不成 number 不影响结果。
  const extreme = (want: 1 | -1) => ys.reduce((best, y) => (sign(sub(y, best)) === want ? y : best))
  const breakevens = crossings.map(toNumber)
  const maxProfit = sign(slope) > 0 ? 'unbounded' : toNumber(extreme(1))
  const maxLoss = sign(slope) < 0 ? 'unbounded' : toNumber(extreme(-1))
  if (![...breakevens, maxProfit, maxLoss].every((item) => item === 'unbounded' || Number.isFinite(item))) return bad
  return { ok: true, value: { breakevens, maxProfit, maxLoss } }
}

export type ScenarioCell = PositionGreeks & { pnl: number }

/**
 * 情景网格（算不出来的格子是 null）：行是现价变动（比例，0.1 是涨 10%），列是波动率变动（绝对值，0.1 是加 10 个波动率点）。
 * 档位由调用方给，包里不写死；返回 cells[行][列]。波动率平移到非正的那一格按 MIN_VOL 算（契约见 Scenario.volShift）。
 */
export function scenarioGrid(
  legs: readonly Leg[],
  base: { spot: number; rate: number; yearsForward?: number },
  spotMoves: readonly number[],
  volMoves: readonly number[],
): (ScenarioCell | null)[][] {
  return spotMoves.map((move) =>
    volMoves.map((volShift) => {
      const scenario: Scenario = { ...base, spot: base.spot * (1 + move), volShift }
      const pnl = positionPnl(legs, scenario)
      const sums = positionGreeks(legs, scenario)
      return pnl === null || sums === null ? null : { pnl, ...sums }
    }),
  )
}

/**
 * 用线性品种（永续、期货、现货）把合计 Delta 对冲到零要多少张：正数是买，负数是卖。
 * 按整张取整（向最接近的整数），同时给出取整后剩下的 Delta。合约乘数不是有限正数、或结果算不出有限值返回 null。
 */
export function deltaHedge(
  positionDelta: number,
  hedgeMultiplier: number,
): { contracts: number; residualDelta: number } | null {
  if (!(hedgeMultiplier > 0 && Number.isFinite(hedgeMultiplier))) return null
  const contracts = Math.round(-positionDelta / hedgeMultiplier)
  // Math.round(-0) 是 -0；对外一律给 0。
  const whole = contracts === 0 ? 0 : contracts
  return allFinite({ contracts: whole, residualDelta: positionDelta + whole * hedgeMultiplier })
}
