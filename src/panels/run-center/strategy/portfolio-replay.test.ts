// SPDX-License-Identifier: AGPL-3.0-only
import { it, expect } from 'vite-plus/test'
import { alignedReturns, covariance, factorRisk } from './portfolio-optimizer'
import {
  adjustedSeries,
  dayLiquidity,
  replayAllocation,
  trainPortfolio,
  capacityEdge,
  replayAttribution,
} from './portfolio-replay'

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

it('容量临界点按每笔需求反求，成交量为零和没有换手的期间分别处理', () => {
  const path = replayAllocation(
    [0.5, 0.5],
    [1, 0],
    [
      [0, 0],
      [0, 0],
    ],
    1000,
    0,
  )!.path
  const flow = [
    [3000, 1000],
    [0, 0],
  ]
  expect(capacityEdge(path, flow, 10)).toMatchObject({ capital: 200, day: 0, asset: 1, permitted: 100 })
  expect(
    capacityEdge(
      path,
      [
        [0, 1000],
        [0, 0],
      ],
      10,
    )?.capital,
  ).toBe(0)
  expect(capacityEdge(path, [[1000]], 10)).toBeNull()
  expect(
    capacityEdge(
      replayAllocation(
        [1, 0],
        [1, 0],
        [
          [0, 0],
          [0, 0],
        ],
        1000,
        0,
      )!.path,
      flow,
      10,
    ),
  ).toBeNull()
})

it('样本外按逐日变动持仓分解净收益、波动和跟踪误差，交易量受限与资金缺口不重复计', () => {
  const returns = [
    [0, -0.15, 0.07],
    [0, 0.05, 0.03],
  ]
  const reference = replayAllocation([0.5, 0.5], [0.5, 0.5], returns, 100, 10)!
  const replay = replayAllocation([0.5, 0.5], [1, 0], returns, 1000, 10, {
    flow: [
      [2000, 100],
      [1000, 1000],
      [1000, 1000],
    ],
    participation: 50,
  })!
  const report = replayAttribution(replay.path, reference.path)!
  expect(replay.path[0].legs[1].volumeGap).toBeCloseTo(450)
  expect(replay.path[0].legs[0].cashGap).toBeGreaterThan(450)
  expect(report.parts[0].net + report.parts[1].net).toBeCloseTo(replay.change * 1000)
  expect(report.parts[0].cost + report.parts[1].cost).toBeCloseTo(replay.cost)
  expect(report.parts[0].risk! + report.parts[1].risk!).toBeCloseTo(report.volatility!)
  expect(report.parts[0].active! + report.parts[1].active!).toBeCloseTo(report.tracking!)
  expect(report.tail[0].day).toBe(1)
  expect(report.loss).toBeCloseTo(-report.tail[0].value)
  for (const day of replay.path) {
    for (const l of day.legs) expect(Math.abs(l.request)).toBeCloseTo(Math.abs(l.trade) + l.volumeGap + l.cashGap)
    expect(day.closing - day.opening).toBeCloseTo(day.legs[0].net + day.legs[1].net)
  }
  expect(replayAttribution(replay.path, reference.path.slice(1))).toBeNull()
  expect(replayAttribution(reference.path, reference.path)!.tracking).toBeCloseTo(0)
})

it('流动性不变且冲击关闭时与原回放一致，零流动性没有成交或虚构的参与率', () => {
  const base = { flow: [[1000, 1000]], participation: 100 }
  const run = (impactBp = 0, liquidityPct = 100) =>
    replayAllocation([1, 0], [0, 1], [[0], [0]], 1000, 10, { ...base, impactBp, liquidityPct })
  expect(run()).toEqual(replayAllocation([1, 0], [0, 1], [[0], [0]], 1000, 10, base))
  const empty = run(100, 0)!
  expect(empty.traded).toBe(0)
  expect(empty.cost).toBe(0)
  expect(empty.path[0].legs.every((l) => l.participation === null)).toBe(true)
  expect(run(-1)).toBeNull()
  expect(run(9990)).toBeNull()
  expect(run(10, 101)).toBeNull()
})

it('压力后按各腿实际参与率扣冲击，先卖后买现金守恒，冲击与基础单边费用分列', () => {
  const compare = (liquidityPct: number) =>
    replayAllocation([1, 0], [0, 1], [[0], [0]], 1000, 10, {
      flow: [[2000, 4000]],
      participation: 50,
      impactBp: 100,
      liquidityPct,
    })!
  const result = compare(50)
  const [sale, buy] = result.path[0].legs
  expect(sale.trade).toBe(-500)
  expect(sale.volumeGap).toBe(500)
  expect(sale.commission).toBeCloseTo(0.5)
  expect(sale.impact).toBeCloseTo(500 * 0.01 * Math.sqrt(0.5))
  expect(buy.participation).toBeCloseTo(buy.trade / 2000)
  expect(buy.impact).toBeCloseTo(buy.trade * 0.01 * Math.sqrt(buy.trade / 2000))
  expect(buy.cashGap).toBeGreaterThan(500)
  expect(result.path[0].cash).toBeCloseTo(0, 9)
  expect(500 - sale.cost).toBeCloseTo(buy.trade + buy.cost, 9)
  expect(result.cost).toBeCloseTo(result.commission + result.impact, 9)
  expect(result.path[0].closing).toBeCloseTo(1000 - result.cost, 9)
  expect(compare(100).traded).toBeGreaterThan(result.traded)
  expect(capacityEdge(compare(100).path, [[2000, 4000]], 50, 50)?.capital).toBeCloseTo(500)
  const attribution = replayAttribution(result.path, compare(100).path)!
  expect(attribution.parts[1].impact).toBeCloseTo(buy.impact)
  expect(attribution.parts[0].commission).toBeCloseTo(sale.commission)
})

it('后复权按各交易日生效的因子修正收益，不用未来数据，原始量价仍用来估算流动性', () => {
  const periods = [
    { start: 10, end: 20 },
    { start: 20, end: 30 },
  ]
  const bars = [
    [
      { open: 1, settleAt: 10, close: '100', volume: 1 },
      { open: 11, settleAt: 20, close: '50', volume: 30 },
      { open: 21, settleAt: 30, close: '55', volume: 40 },
    ],
  ]
  const ex = { time: 11, factor: 2 }
  const apply = (table: { time: number; factor: number }[]) => adjustedSeries(periods, [[-0.5, 0.1]], bars, [table])
  expect(apply([{ time: 31, factor: 4 }, ex])).toEqual([[0, 0.1]])
  expect(apply([])).toEqual([[-0.5, 0.1]])
  expect(apply([ex, ex])).toBeNull()
  expect(apply([{ time: 21, factor: 0 }])).toBeNull()
  expect(dayLiquidity(periods, bars)).toEqual([[1500], [2200]])
})
