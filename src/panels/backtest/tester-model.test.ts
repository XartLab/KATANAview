// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import type { BacktestTrade } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { backtestSetup, withCosts, pineCostKey, withSpan } from '../kit/order/backtest-setup'
import { fundingCurve, marginCurve } from '../kit/order/tester-view'
import { compareStrategies, distribution, exposure, tradeBook } from './tester-model'

const trade = (id: number, pnl: number): BacktestTrade => ({
  id,
  pnl,
  open: false,
  side: 'long',
  entryTime: id,
  entryBar: id,
  entryPrice: 12,
  exitTime: id + 1,
  exitBar: id + 1,
  exitPrice: 12 + pnl,
  quantity: 1,
  signal: 0,
  exitSignal: null,
  maxDrawdown: 0,
  maxRunup: 0,
  commission: 0,
})
const run = (capital: number, equity: number[], pnl: number): StrategyRun => ({
  origin: 'pine',
  chartId: 'c',
  layerId: 'l',
  key: 'c:l',
  symbol: 'BTC',
  title: 'test',
  calendar: 'always',
  signals: [],
  times: equity.map((_, i) => i * 86400000),
  initialCapital: capital,
  status: { kind: 'done', result: { trades: [trade(0, pnl)], equity, skipped: [], fills: [] } },
})
it('保留最新一万笔，累计与原序号包含被截掉的平仓，未平不计入', () => {
  const trades = Array.from({ length: 10001 }, (_, i) => trade(i, i === 0 ? -3 : 1)).reverse()
  expect(tradeBook(trades.slice(1)).rows[0]).toMatchObject({ number: 1, cumulative: -3 })
  const book = tradeBook([...trades, { ...trade(7, 10), open: true, exitBar: null, exitTime: null }])
  expect(book.total).toBe(10001)
  expect(book.rows).toHaveLength(10000)
  expect(book.rows[0]).toMatchObject({ number: 2, cumulative: -2 })
  expect(book.rows.at(-1)?.cumulative).toBe(9997)
  expect(distribution(trades)).toMatchObject({ best: 10000, worst: 0, stats: { largestLoss: 0 } })
})
it('多笔重叠持仓不重复计，同根平仓不占收盘柱', () => {
  expect(
    exposure({
      equity: [1, 1, 1, 1],
      trades: [{ ...trade(0, 1), exitBar: 2 }, trade(1, 1), { ...trade(3, 1), exitBar: 3 }],
    }),
  ).toBe(0.5)
})
it('合并按等本金，相关按同根收益率，错位时不拼接', () => {
  const a = run(100, [100, 110, 120], 20),
    b = run(1000, [1000, 900, 800], -200)
  const result = compareStrategies([a, b], 2)
  expect(result?.combined.stats).toMatchObject({ totalReturn: 0, profitFactor: 1, count: 2, winRate: 0.5 })
  expect(result?.pairs[0]?.value).toBeCloseTo(1)
  expect(compareStrategies([a, { ...b, times: [1, 2, 3] }], 2)).toBeNull()
})
it('等本金抵消的尾差不产生夏普，换顺序也一样', () => {
  const runs = [1, 8, -9].map((delta) => run(10000, [10000, 10000 + delta, 10000], 0))
  expect(compareStrategies(runs, 2)?.combined.sharpe).toBeNull()
  expect(compareStrategies(runs.reverse(), 2)?.combined.sharpe).toBeNull()
})
it('盘中有起伏、日终合计不变，也不产生夏普', () => {
  const start = Date.UTC(2026, 9, 1) - 8 * 3_600_000
  const runs = [
    [2, 1],
    [0, 8],
    [0, -9],
  ].map(([noon, close]) => ({
    ...run(
      10000,
      Array.from({ length: 72 }, (_, i) => 10000 + (i === 44 ? noon! : i === 47 ? close! : 0)),
      0,
    ),
    times: Array.from({ length: 72 }, (_, i) => start + i * 3_600_000),
  }))
  expect(compareStrategies(runs, 2)?.combined.sharpe).toBeNull()
  expect(compareStrategies(runs.reverse(), 2)?.combined.sharpe).toBeNull()
})
it('亏光后只用同一时段的两组收益，权益缺尾时不比较', () => {
  const a = run(100, [100, 110, 0, 0], -100)
  const b = run(100, [100, 110, 99, 108.9], 8.9)
  expect(compareStrategies([a, b], 0)?.pairs[0]?.value).toBeCloseTo(1)
  const cut = { ...a, times: [...a.times, 345600000] }
  expect(compareStrategies([cut, cut], 0)).toBeNull()
})
it('改本金和每单佣金后切区间仍保留，只应用于原图层，清空还原', () => {
  const key = pineCostKey('BTC', 'a')
  const backtest = withCosts({}, key, { capital: 500, commission: 25, mode: 'cash_per_order', slippage: 0 })
  const settings = { backtest: withSpan({ backtest }, 'BTC|D', { from: 1, to: 2, days: null }) }
  const { costs } = backtestSetup(settings)
  expect(costs[key]).toEqual({ capital: 500, commission: 25, mode: 'cash_per_order', slippage: 0 })
  expect(costs[pineCostKey('BTC', 'b')]).toBeUndefined()
  expect(
    backtestSetup({
      backtest: withCosts(settings, key, {
        capital: undefined,
        commission: undefined,
        mode: undefined,
        slippage: undefined,
      }),
    }).costs[key],
  ).toBeUndefined()
})
it('资金费只读实际结算，扣款为负，缺值不画零线', () => {
  const a = run(100, [100, 110, 120], 20)
  expect(fundingCurve(a)).toBeNull()
  if (a.status.kind === 'done')
    a.status.result.funding = {
      kind: 'ok',
      charges: [
        { bar: 1, trade: 0, amount: -2 },
        { bar: 2, trade: 0, amount: 1 },
      ],
    }
  expect(fundingCurve(a)).toEqual([0, -2, -1])
})
it('收盘所需保证金随反手切换比例，缺少比例不画线', () => {
  const a = run(100, [100, 110, 120], 20)
  a.prices = { firstOpen: 10, closes: [10, 12, 14] }
  expect(marginCurve(a)).toBeNull()
  if (a.status.kind !== 'done') throw new Error('缺少回测结果')
  a.status.result.margin = { long: 50, short: 25, declared: true }
  a.status.result.fills = [
    { bar: 0, time: 0, side: 'buy', qty: 2, price: 10, commission: 0, trade: 0, role: 'entry' },
    { bar: 1, time: 1, side: 'sell', qty: 3, price: 12, commission: 0, trade: 1, role: 'entry' },
    { bar: 2, time: 2, side: 'buy', qty: 1, price: 14, commission: 0, trade: 1, role: 'exit' },
  ]
  expect(marginCurve(a)).toEqual([10, 3, 0])
  a.status.result.margin.short = 0
  expect(marginCurve(a)).toBeNull()
})
