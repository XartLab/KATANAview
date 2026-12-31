// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect, describe } from 'vite-plus/test'
import { checkRounded, commonReturns, solveWeights, covariance, factorRisk } from './portfolio-optimizer'

const a = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 0.01 : -0.01))
const b = Array.from({ length: 40 }, (_, i) => (i % 4 < 2 ? 0.02 : -0.02))
const goals = [
  { current: 0.4, goal: 0.4, locked: false },
  { current: 0.4, goal: 0.4, locked: false },
]
const rules = { limit: 1, turnover: 2, risk: 1, feeBp: 0 }

describe('组合联合试算', () => {
  it('按持仓分摊共同与剩余波动，跨持仓与跨因子都能回加，因子共线不分摊', () => {
    const c = a.map((v, i) => v * 0.5 - b[i] * 0.25 + (i % 8 < 4 ? 0.01 : -0.01))
    const data = [a, b, c],
      cov = covariance(data),
      weights = [0.3, 0.2, 0.5],
      primary = [1, 0, 0]
    const report = factorRisk(data, cov, weights, primary, [0, 1, 0])
    for (const part of report.parts)
      expect(part.first! + part.other! + part.remainder!).toBeCloseTo(part.contribution!, 10)
    expect(report.parts.reduce((sum, p) => sum + p.first!, 0)).toBeCloseTo(report.factorShares[0]! * report.risk, 10)
    expect(report.parts.reduce((sum, p) => sum + p.remainder!, 0)).toBeCloseTo(report.residual! ** 2 / report.risk, 10)
    expect(report.parts[2].other).toBeLessThan(0)
    expect(factorRisk(data, cov, weights, primary, primary).parts[0]).toMatchObject({
      first: null,
      other: null,
      remainder: null,
    })
  })
  it('独立基准只解释自身方差，风险和尾部贡献都能加回组合', () => {
    const data = [a, b]
    const view = factorRisk(data, covariance(data), [0.5, 0.5], [1, 0])
    expect(view.beta).toBeCloseTo(0.5)
    expect(view.explained).toBeCloseTo(0.2)
    expect(view.parts[0].contribution! + view.parts[1].contribution!).toBeCloseTo(view.risk)
    expect(view.count).toBe(2)
    expect(view.loss).toBeCloseTo(0.015)
    expect(view.parts[0].loss).toBeCloseTo(0.005)
    expect(view.residual! ** 2).toBeCloseTo(0.25 * covariance(data)[1][1], 9)
    expect(factorRisk(data, covariance(data), [0.5, 0.5], [0, 0])).toMatchObject({
      beta: null,
      residual: null,
      explained: null,
    })
    const hedged = [a, a.map((v) => -v)]
    expect(factorRisk(hedged, covariance(hedged), [0.7, 0.3], [1, 0]).parts[1].contribution!).toBeLessThan(0)
  })
  it('双方端点必须完全相同，不能用未结算、停牌和重复收盘', () => {
    const series = [1, 2, 4, 8, 16, 32].map((v, i) => ({ settleAt: i + 1, close: String(v) }))
    expect(commonReturns([series, series.filter((x) => x.settleAt !== 3)], 5)).toEqual([
      [1, 1],
      [1, 1],
    ])
    expect(commonReturns([series, [...series, series[1]]], 4)).toEqual([[1], [1]])
    expect(commonReturns([series, series.map((x) => ({ ...x, settleAt: x.settleAt + 0.1 }))], 5)).toEqual([[], []])
  })
  it('独立收益按反方差配置，现金保持两成，交易成本和跟踪目标会改变解', () => {
    const fit = solveWeights(goals, [a, b], rules)
    if (fit.issue) throw Error(fit.issue)
    expect(fit.weights[0]).toBeCloseTo(0.64, 6)
    expect(fit.weights[1]).toBeCloseTo(0.16, 6)
    expect(fit.after.volatility).toBeLessThan(fit.before.volatility)
    expect(fit.after.tracking).toBeGreaterThan(0)
    expect(fit.after.shares[0]! + fit.after.shares[1]!).toBeCloseTo(1)
    for (const extra of [{ risk: 0 }, { feeBp: 100 }, { turnover: 0 }]) {
      const result = solveWeights(goals, [a, b], { ...rules, ...extra })
      if (result.issue) throw Error(result.issue)
      expect(result.weights[0]).toBeCloseTo(0.4, 7)
    }
  })
  it('跟踪误差上限参与优化，最小可行值受换手限制，零限额仍可求解', () => {
    const fit = solveWeights(goals, [a, b], { ...rules, maxTracking: 0.001 })
    if (fit.issue) throw Error(fit.issue)
    const move = 0.001 / Math.sqrt(((0.01 ** 2 + 0.02 ** 2) * 40) / 39)
    expect(fit.weights[0]).toBeCloseTo(0.4 + move, 6)
    expect(fit.after.tracking).toBeLessThanOrEqual(0.001)
    expect(fit.after.volatility).toBeLessThan(fit.before.volatility)
    const off = [
      { ...goals[0], current: 0.5 },
      { ...goals[1], current: 0.3 },
    ]
    const pinned = solveWeights(off, [a, b], { ...rules, feeBp: 100, maxTracking: 0 })
    if (pinned.issue) throw Error(pinned.issue)
    expect(pinned.after.tracking).toBeCloseTo(0, 9)
    const blocked = solveWeights(off, [a, b], { ...rules, turnover: 0, maxTracking: 0.001 })
    if (blocked.issue !== 'tracking') throw Error('required tracking minimum')
    expect(blocked.minimum).toBeCloseTo((0.1 * 0.001) / move, 8)
    for (const maxTracking of [-1, NaN, Infinity])
      expect(solveWeights(goals, [a, b], { ...rules, maxTracking }).issue).toBe('input')
  })

  it('双向换手与单项上限、锁定目标共同生效，换手含在途差额', () => {
    const items = [...goals, { current: 0.05, goal: 0.1, locked: true }]
    const fit = solveWeights(items, [a, b, a.map(() => 0)], { ...rules, turnover: 0.25, limit: 0.58 })
    if (fit.issue) throw Error(fit.issue)
    expect(fit.weights[0]).toBeCloseTo(0.5)
    expect(fit.weights[1]).toBeCloseTo(0.3)
    expect(fit.weights[2]).toBe(0.1)
    expect(fit.traded).toBeCloseTo(0.25)
    const capped = solveWeights(items, [a, b, a.map(() => 0)], { ...rules, limit: 0.43 })
    if (capped.issue) throw Error(capped.issue)
    expect(capped.weights[0]).toBeCloseTo(0.43)
    expect(solveWeights(items, [], { ...rules, turnover: 0.01 })).toEqual({ issue: 'turnover', minimum: 0.05 })
    expect(solveWeights(items, [], { ...rules, limit: 0.08 }).issue).toBe('locked')
    expect(solveWeights(items, [], { ...rules, limit: 0.3 }).issue).toBe('limit')
    expect(solveWeights(items, [a, b, []], rules).issue).toBe('history')
  })
  it('现有持仓超限时，强制调低也计入最低换手', () => {
    const items = [
      { ...goals[0], current: 0.8 },
      { ...goals[1], current: 0.2 },
    ]
    const fit = solveWeights(items, [a, b], { ...rules, turnover: 0.4, limit: 0.5 })
    if (fit.issue) throw Error(fit.issue)
    expect(fit.weights[0]).toBeCloseTo(0.5)
    expect(fit.traded).toBeCloseTo(0.4)
    expect(solveWeights(items, [a, b], { ...rules, turnover: 0.39, limit: 0.5 }).issue).toBe('turnover')
  })
})

it('整手成交后按实际配置复算跟踪误差和现金，逐项贡献可回加', () => {
  const cov = [
    [0.0004, 0.0002],
    [0.0002, 0.0004],
  ]
  const caps = { ...rules, limit: 0.45, turnover: 0.05, feeBp: 10, maxTracking: 0.001 }
  const positions = [{ ...goals[0], locked: true }, goals[1]]
  const result = checkRounded(cov, positions, [0.5, 0.35], caps)!
  expect(result.tracking).toBeCloseTo(Math.sqrt(0.000003), 10)
  expect(result.excess).toBeCloseTo(result.tracking - 0.001, 10)
  expect(result.attribution.reduce((s, a) => s + a.contribution, 0)).toBeCloseTo(result.tracking, 10)
  expect(result.attribution[0]).toMatchObject({ outside: true, moved: true })
  expect(result.cash).toBeCloseTo(0.15 - 0.00015)
  expect(result.shortCash && result.overTurnover).toBe(true)
  expect(checkRounded(cov, positions, [0.4, null], caps)).toBeNull()
})
