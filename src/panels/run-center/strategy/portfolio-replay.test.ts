// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { alignedReturns, covariance, factorRisk } from './portfolio-optimizer'
import { dayLiquidity, replayAllocation, trainPortfolio } from './portfolio-replay'

const a = Array.from({ length: 40 }, (_, i) => (i % 2 ? -0.01 : 0.01))
const b = Array.from({ length: 40 }, (_, i) => (i % 4 < 2 ? 0.02 : -0.02))
const periods = a.map((_, i) => ({ start: i, end: i + 1 }))
const assets = [
  { current: 0.2, goal: 0.4, locked: false },
  { current: 0.5, goal: 0.4, locked: false },
]
const rules = { limit: 1, turnover: 2, risk: 1, feeBp: 0 }

it('独立双因子的方差和主动贡献可回加，共线不强拆', () => {
  const cov = covariance([a, b])
  const view = factorRisk([a, b], cov, [0.6, 0.2], [1, 0], [0, 1], [0.4, 0.4])
  expect(view.beta).toBeCloseTo(0.6)
  expect(view.beta2).toBeCloseTo(0.2)
  expect(view.residual).toBeCloseTo(0)
  expect(view.factorShares[0]! + view.factorShares[1]!).toBeCloseTo(1)
  expect(view.parts[0].active! + view.parts[1].active!).toBeCloseTo(view.tracking)
  expect(factorRisk([a, b], cov, [0.6, 0.2], [1, 0], [0.5, 0])).toMatchObject({
    singular: true,
    beta: null,
    beta2: null,
    explained: null,
  })
})

it('只用样本内求解，修改最后三成不会改变权重；留出段断档拒绝拼收益', () => {
  const first = trainPortfolio(assets, [a, b], periods, rules)
  if (first.issue) throw Error(first.issue)
  expect(first.cut).toBe(28)
  expect(first.periods[0]).toEqual(periods[28])
  const next = trainPortfolio(assets, [a.map((r, i) => (i < 28 ? r : 0.4)), b], periods, rules)
  if (next.issue) throw Error(next.issue)
  expect(first.weights).toEqual(next.weights)
  expect(next.returns[0]).toHaveLength(12)
  expect(
    trainPortfolio(
      assets,
      [a, b],
      periods.map((p, i) => (i === 29 ? { ...p, start: 99 } : p)),
      rules,
    ).issue,
  ).toBe('gap')
  expect(trainPortfolio(assets, [a, b], periods.slice(1), rules).issue).toBe('history')
})

it('成交量与同一天收盘配对，零量与缺量不同，不用重复数据', () => {
  const prices = [
    { settleAt: 1, close: '100' },
    { settleAt: 2, close: '102', volume: 0 },
    { settleAt: 3, close: '99', volume: 20 },
  ]
  const { periods: windows } = alignedReturns([prices], 3)
  expect(dayLiquidity(windows, [prices])).toEqual([[0], [1980]])
  expect(dayLiquidity(windows, [prices.slice(0, 2)])).toBeNull()
  expect(dayLiquidity(windows, [[...prices, prices[2]]])).toBeNull()
})

it('当日只能按上个收盘计算的订单调整；放大资金后日量限制影响覆盖与收益，费用扣现金', () => {
  const compare = (capital: number, limit = false, fee = 0) =>
    replayAllocation(
      [0.5, 0.5],
      [1, 0],
      [
        [0, 0.1],
        [0, 0],
      ],
      capital,
      fee,
      limit
        ? {
            flow: [
              [1000, 1000],
              [1000, 1000],
            ],
            participation: 10,
          }
        : undefined,
    )!
  expect(compare(1000).change).toBeCloseTo(0.1)
  expect(compare(1000, true).change).toBeCloseTo(0.06)
  expect(compare(1000, true).covered).toBeLessThan(1)
  expect(compare(100, true).covered).toBeCloseTo(1)
  expect(compare(1000, false, 100).change).toBeLessThan(0.1)
  expect(compare(1000, false, 100).cost).toBeGreaterThan(0)
  expect(replayAllocation([0.5, 0.5], [1, 0], [[0.2], [0]], 1000, 0)?.change).toBeCloseTo(0.1)
  expect(replayAllocation([0.5, 0.5], [1, 0], [[0], [0]], 1000, 0, { flow: [[1]], participation: 5 })).toBeNull()
})
