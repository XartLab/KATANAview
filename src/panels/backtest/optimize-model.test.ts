// SPDX-License-Identifier: AGPL-3.0-only
import type { SegmentStats } from '@katanaview/market/backtest-stats'
import { describe, expect, it } from 'vite-plus/test'
import type { BacktestRequest, OptimizeRow } from '../../connections/sources/research'
import {
  best,
  carriedOver,
  comboCount,
  defaultRange,
  estimateMs,
  expand,
  numericInputs,
  objectiveValue,
  outcome,
  rangeCount,
  rangeProblem,
  rangeValues,
  rank,
  surroundings,
  withCosts,
} from './optimize-model'

const [fast, , size] = numericInputs([
  { key: 'fast', title: 'Fast length', type: 'int', default: 9, min: 1, max: 500, step: 1 },
  { key: 'slow', title: 'Slow length', type: 'int', default: 21, min: 1, max: 500, step: 1 },
  { key: 'long', title: 'Long only', type: 'bool', default: true },
  { key: 'size', title: 'Size', type: 'float', default: 0.2, min: 0.01, max: 10, step: 0.05 },
])
const range = (from: number, to: number, step: number, on = true) => ({ on, from, to, step })

const segment = (change: Partial<SegmentStats> = {}): SegmentStats => ({
  profit: 100,
  returnRate: 0.01,
  maxDrawdown: -50,
  maxDrawdownRate: -0.005,
  sharpe: 1,
  profitFactor: 1.5,
  winRate: 0.5,
  trades: 40,
  ...change,
})
const row = (index: number, inSample: Partial<SegmentStats>, outSample: Partial<SegmentStats> = {}): OptimizeRow => ({
  index,
  ms: 1,
  whole: segment(),
  inSample: segment(inSample),
  outSample: segment(outSample),
})

describe('范围与组合', () => {
  it('只有整数和小数参数能调，记着它在脚本输入里的位置', () => {
    expect([fast!.index, size!.index]).toEqual([0, 3])
  })

  it('展开含两头，小数不带浮点尾巴；步长除不尽时停在终点之前', () => {
    expect(rangeValues(range(0.1, 0.4, 0.1))).toEqual([0.1, 0.2, 0.3, 0.4])
    expect(rangeValues(range(5, 12, 3))).toEqual([5, 8, 11])
    expect(rangeCount(range(1, 1, 1))).toBe(1)
  })

  it('组数不展开就能数：步长极小也马上有数', () => {
    expect(comboCount([range(0, 1, 1e-9), range(1, 10, 1)])).toBeGreaterThan(1e9)
    expect(comboCount([range(1, 10, 1, false)])).toBe(0)
  })

  it('写错的范围说出是哪种错', () => {
    expect(rangeProblem(fast!, range(1, 9, 0))).toBe('step')
    expect(rangeProblem(fast!, range(9, 1, 1))).toBe('order')
    expect(rangeProblem(fast!, range(0, 9, 1))).toBe('bounds')
    expect(rangeProblem(fast!, range(1, 9, 0.5))).toBe('integer')
    expect(rangeProblem(size!, range(0.1, 0.4, 0.1))).toBeNull()
  })

  it('默认范围含现在的值，不越界', () => {
    for (const [input, current] of [
      [fast!, 9],
      [fast!, 1],
      [fast!, 500],
      [size!, 0.2],
    ] as const) {
      const made = defaultRange(input, current, true)
      expect(rangeProblem(input, made), `${input.key} ${current}`).toBeNull()
      expect(rangeValues(made)).toContain(current)
    }
  })

  it('组合：没调的参数用现在的值，第一个参数变得最慢', () => {
    const axes = [
      { index: 0, key: 'fast', values: [5, 6] },
      { index: 1, key: 'slow', values: [20, 30] },
    ]
    expect(expand(axes, [9, 21, 1])).toEqual([
      [5, 20, 1],
      [5, 30, 1],
      [6, 20, 1],
      [6, 30, 1],
    ])
  })
})

describe('排名与提醒', () => {
  it('只看样本内：样本外再好也不影响次序', () => {
    const rows = [row(0, { returnRate: 0.01 }, { returnRate: 9 }), row(1, { returnRate: 0.02 }, { returnRate: -9 })]
    expect(rank(rows, 'profit').map((item) => item.index)).toEqual([1, 0])
  })

  it('笔数太少的排在后面；都太少时照排；一样时按序号；失败的不进排名', () => {
    const rows = [
      row(2, { sharpe: 1 }),
      row(0, { sharpe: 9, trades: 29 }),
      row(1, { sharpe: 1 }),
      { index: 3, error: 'x' },
    ]
    expect(rank(rows, 'sharpe').map((item) => item.index)).toEqual([1, 2, 0])
    const few = [row(0, { sharpe: 1, trades: 3 }), row(1, { sharpe: 2, trades: 3 })]
    expect(best(rank(few, 'sharpe'), 'sharpe')?.index).toBe(1)
    expect(best(rank([row(0, { sharpe: null })], 'sharpe'), 'sharpe')).toBeNull()
  })

  it('目标值都是越大越好；没赚也没回撤时收益回撤比算不出来', () => {
    expect(objectiveValue(segment(), 'returnToDrawdown')).toBe(2)
    expect(objectiveValue(segment({ maxDrawdown: 0, profit: 0 }), 'returnToDrawdown')).toBeNull()
    expect(objectiveValue(segment(), 'drawdown')).toBe(-0.005)
  })

  it('没有亏损不是算不出来：排在亏钱的前面，几组都没有亏损时赚得多的在前；一笔没平才算不出来', () => {
    const flawless = { profitFactor: null, winRate: 1, maxDrawdown: 0 }
    const rows = [
      row(0, { profitFactor: 0.4, profit: -50, returnRate: -0.05 }),
      row(1, { ...flawless, returnRate: 0.01 }),
      row(2, { ...flawless, returnRate: 0.02 }),
      row(3, { profitFactor: 3 }),
    ]
    expect(rank(rows, 'profitFactor').map((item) => item.index)).toEqual([2, 1, 3, 0])
    expect(best(rank(rows, 'returnToDrawdown'), 'returnToDrawdown')?.index).toBe(2)
    expect(objectiveValue(segment({ profitFactor: null, winRate: null, trades: 0 }), 'profitFactor')).toBeNull()
    expect(objectiveValue(segment({ profitFactor: null, winRate: 0 }), 'profitFactor')).toBeNull()
    const axes = [{ index: 0, key: 'fast', values: [1, 2, 3, 4] }]
    const combos = expand(axes, [0])
    expect(surroundings(axes, combos, rows, 1, 'profitFactor')).toMatchObject({ worst: 0.4, median: Infinity })
  })

  it('样本外：没平过仓、笔数太少都看不出好坏，够了才说赚不赚', () => {
    const at = (change: Partial<SegmentStats>) => outcome(segment(change))
    expect(at({ trades: 0, profit: 0 })).toBe('none')
    expect(at({ trades: 29, profit: -5 })).toBe('few')
    expect(at({ trades: 30, profit: -5 })).toBe('lost')
    expect(at({ trades: 30, profit: 5 })).toBe('won')
  })

  it('计入成本只换手续费和滑点，不改图上那份请求；没填照图上的', () => {
    const request = { source: 's', strategy: { commission_percent: 0.03, slippage_ticks: 2, qty_value: 1 } }
    const given = request as unknown as BacktestRequest
    expect(withCosts(given, { commission: 0.05, slippage: 1 }).strategy).toEqual({
      commission_percent: 0.05,
      slippage_ticks: 1,
      qty_value: 1,
    })
    expect(withCosts(given, { commission: 0.05, slippage: null }).strategy).toMatchObject({ slippage_ticks: 2 })
    expect(withCosts(given, { commission: null, slippage: 0 }).strategy).toMatchObject({
      commission_percent: 0.03,
      slippage_ticks: 0,
    })
    expect(request.strategy.commission_percent).toBe(0.03)
    expect(withCosts(given, null)).toBe(given)
  })

  it('周围：各差一档以内，多数不赚钱就是孤立的好结果', () => {
    const axes = [
      { index: 0, key: 'fast', values: [1, 2, 3, 4] },
      { index: 1, key: 'slow', values: [10, 20, 30] },
    ]
    const combos = expand(axes, [0, 0])
    const at = combos.findIndex(([a, b]) => a === 2 && b === 10)
    const rows = combos.map(([a], index) =>
      row(index, index === at ? { returnRate: 0.5 } : a === 1 ? {} : { profit: -10, returnRate: -0.01 }),
    )
    // (1,10) (1,20) (2,20) (3,10) (3,20)：两组赚、三组亏。
    expect(surroundings(axes, combos, rows, at, 'profit')).toEqual({
      count: 5,
      profitable: 2,
      median: -0.01,
      worst: -0.01,
      isolated: true,
    })
    expect(surroundings(axes, combos, [rows[at]!], at, 'profit')).toMatchObject({
      count: 0,
      median: null,
      isolated: false,
    })
  })

  it('样本内赚钱的里面，样本外也赚的有几组，笔数太少看不出的另算', () => {
    const rows = [row(0, {}, {}), row(1, {}, { profit: -1 }), row(2, { profit: -1 }, {}), row(3, {}, { trades: 2 })]
    expect(carriedOver(rows)).toEqual({
      inSample: 3,
      both: 1,
      unclear: 1,
    })
  })

  it('估时：按线程数分摊，只有一组时不打折', () => {
    expect(estimateMs(100, 100, 4)).toBe(2500)
    expect(estimateMs(100, 1, 4)).toBe(100)
  })
})
