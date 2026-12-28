// SPDX-License-Identifier: AGPL-3.0-only
// 多腿仓位的价值、盈亏、合计希腊值、到期盈亏的形状与情景网格（#2448，给 #2450 的仓位构建器用）。
// 信息结构参照 OpenAlgo（AGPL-3.0，提交 31a37b7）frontend/src/components/strategy-builder/ 的收益图与盈亏平衡点，
// 它只有单一维度的模拟；现价 × 波动率的二维网格照专业工具的做法补（Deribit 组合保证金的风险矩阵也是这两个轴，
// 出处见 #2448，原文待核对）。这里没有搬它的代码。
import { MIN_VOL, rawGreeks, rawPrice } from './black76.ts'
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

/** 一组带符号项的和，连同各项参与运算的量级之和与项数。 */
type Sum = { value: number; magnitude: number; terms: number }

/**
 * 只把舍入误差归零：和的绝对值不超过各项舍入误差的上界（量级 × 机器精度，连加法再按项数放大）才是 0。
 * 可精确表示的净额（净空一张、远小于现价的权利金）比这个界大，原样保留。原始和或量级不是有限数时给 NaN，调用方按算不出来处理。
 */
function settled({ value, magnitude, terms }: Sum): number {
  if (!Number.isFinite(value) || !Number.isFinite(magnitude)) return Number.NaN
  return Math.abs(value) <= magnitude * Number.EPSILON * (terms + 4) ? 0 : value
}

/**
 * 到期盈亏的盈亏平衡点、最大盈利与最大亏损。
 * 到期盈亏只在各行权价处拐弯，所以在 0、各行权价、最高行权价之上各取一点就能精确求出，不用扫网格。
 * 期权腿不止一个到期日时返回 mixed-expiries（那时「到期盈亏」还依赖剩下那些腿的波动率，不是一条固定的折线）。
 * 某条腿算不出价值（远期价比例、行权价等无效）时返回 bad-input。
 */
export function expiryProfile(legs: readonly Leg[], rate = 0): Result<ExpiryProfile> {
  const expiries = new Set<number>()
  const strikes = new Set<number>()
  for (const leg of legs) {
    if (leg.type !== 'option') continue
    expiries.add(leg.years)
    // 到期时用的是远期价对行权价；换成现价，拐点在 行权价 ÷ 比例。
    strikes.add(leg.strike / leg.forwardRatio)
  }
  if (expiries.size > 1) return { ok: false, reason: 'mixed-expiries' }
  const yearsForward = expiries.size === 1 ? [...expiries][0] : 0
  const at = (spot: number): number => {
    const scenario: Scenario = { spot, rate, yearsForward }
    let magnitude = 0
    for (const leg of legs) {
      // 远期价比例不是 1 时，现价 × 比例本身带舍入（拐点处 行权价 ÷ 比例 × 比例 未必回到行权价）。
      const forward = leg.type === 'option' && leg.forwardRatio !== 1 ? spot * leg.forwardRatio : 0
      magnitude += Math.abs(size(leg)) * (Math.abs(unitValue(leg, scenario)) + Math.abs(leg.entryPrice) + forward)
    }
    return settled({ value: rawPnl(legs, scenario), magnitude, terms: legs.length })
  }
  const kinks = [...strikes].sort((a, b) => a - b)
  // 现价的下界是 0；公式里现价与远期价要大于 0，用一个极小的正数代表（乘上远期价比例后仍不下溢成 0）。
  const floor = 1e-300
  const top = kinks.at(-1) ?? 1
  const beyond = top * 2
  const xs = [floor, ...kinks, beyond]
  const ys = xs.map(at)
  if (!ys.every(Number.isFinite)) return { ok: false, reason: 'bad-input' }
  // 最高行权价之上的斜率直接由腿的构成得出（线性腿 1、看涨是比例、看跌 0），不用两点相减。
  // 各腿相加本身也会留下浮点残差（0.1 + 0.2 − 0.3），按舍入误差界归零；盈亏平衡点与最大盈亏共用这一个值。
  let slope = 0
  let gross = 0
  for (const leg of legs) {
    if (leg.type === 'option' && leg.kind !== 'call') continue
    const part = leg.type === 'linear' ? size(leg) : size(leg) * leg.forwardRatio
    slope += part
    gross += Math.abs(part)
  }
  const tailSlope = settled({ value: slope, magnitude: gross, terms: legs.length })
  if (!Number.isFinite(tailSlope)) return { ok: false, reason: 'bad-input' }
  const breakevens: number[] = []
  for (let i = 0; i + 1 < xs.length; i++) {
    const [x0, x1, y0, y1] = [xs[i]!, xs[i + 1]!, ys[i]!, ys[i + 1]!]
    if (y0 === 0 && (i === 0 || ys[i - 1] !== 0)) breakevens.push(i === 0 ? 0 : x0)
    if ((y0 < 0 && y1 > 0) || (y0 > 0 && y1 < 0)) breakevens.push(x0 + ((x1 - x0) * -y0) / (y1 - y0))
  }
  // 取样点之上还是同一条直线：它在更高处过零的话也是盈亏平衡点。
  const far = ys.at(-1)!
  if (far === 0) {
    // 最末取样点自己就是盈亏平衡点：上面的循环只收每段的左端点，这一段没人收（#2457 审查）。
    if (ys[ys.length - 2] !== 0) breakevens.push(beyond)
  } else if (tailSlope !== 0 && far / tailSlope < 0) {
    breakevens.push(beyond - far / tailSlope)
  }
  const inner = ys.slice(0, -1)
  if (!breakevens.every(Number.isFinite)) return { ok: false, reason: 'bad-input' }
  return {
    ok: true,
    value: {
      breakevens,
      maxProfit: tailSlope > 0 ? 'unbounded' : Math.max(...inner),
      maxLoss: tailSlope < 0 ? 'unbounded' : Math.min(...inner),
    },
  }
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
