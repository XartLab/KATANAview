// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  exitTrial,
  trialAxes,
  trialGrid,
  trialSummary,
  type TrialBars,
  type TrialTrade,
} from './backtest-exit-trial.ts'

const OFF = { unit: 'percent', value: null } as const
const pct = (value: number) => ({ unit: 'percent', value }) as const
const money = (value: number) => ({ unit: 'money', value }) as const

const bars = (rows: [number, number, number][]): TrialBars => ({
  open: rows.map((row) => row[0]),
  high: rows.map((row) => row[1]),
  low: rows.map((row) => row[2]),
})

const long = (patch: Partial<TrialTrade> = {}): TrialTrade => ({
  side: 'long',
  entryBar: 1,
  exitBar: 4,
  entryPrice: 100,
  exitPrice: 110,
  quantity: 2,
  // 毛利 (110-100)*2 = 20，费用 1
  pnl: 19,
  open: false,
  ...patch,
})

// 第 1 根进场，第 4 根出场（出场那根不算）。
const path = bars([
  [100, 100, 100],
  [100, 102, 99],
  [101, 103, 97],
  [98, 112, 96],
  [110, 110, 109],
])

describe('exitTrial 手算', () => {
  it('止损在第 2 根碰到，按止损价成交，费用沿用实际', () => {
    const { rows } = exitTrial([long()], path, pct(2), OFF)
    // 止损价 98；毛利 (98-100)*2 = -4；费用 = 20 - 19 = 1；试算 -5
    expect(rows[0]).toMatchObject({ outcome: 'stop', fill: 98, exitBar: 2, actual: 19, test: -5 })
  })

  it('只开止盈：第 3 根碰到 110，结果与实际一样', () => {
    const { rows } = exitTrial([long()], path, OFF, pct(10))
    expect(rows[0]).toMatchObject({ outcome: 'target', fill: 110, test: 19 })
  })

  it('同一根里止损止盈都碰到，按止损', () => {
    const wide = bars([
      [100, 105, 95],
      [100, 100, 100],
      [100, 100, 100],
    ])
    const trade = long({ entryBar: 0, exitBar: 2, exitPrice: 100, pnl: -1, quantity: 1 })
    const { rows } = exitTrial([trade], wide, pct(4), pct(4))
    expect(rows[0]).toMatchObject({ outcome: 'stop', fill: 96 })
  })

  it('跳空穿过止损：按那根开盘价成交（进场那根不查跳空）', () => {
    const gap = bars([
      [100, 101, 99],
      [90, 91, 88],
      [90, 90, 90],
    ])
    const trade = long({ entryBar: 0, exitBar: 2, exitPrice: 90, quantity: 1, pnl: -10 })
    const { rows } = exitTrial([trade], gap, pct(5), OFF)
    expect(rows[0]).toMatchObject({ outcome: 'stop', fill: 90, exitBar: 1, test: -10 })
  })

  it('做空：止损在上方，止盈在下方', () => {
    const up = bars([
      [100, 100, 100],
      [100, 106, 99],
      [100, 100, 100],
    ])
    const short: TrialTrade = {
      side: 'short',
      entryBar: 1,
      exitBar: 2,
      entryPrice: 100,
      exitPrice: 100,
      quantity: 1,
      pnl: 0,
      open: false,
    }
    expect(exitTrial([short], up, pct(5), OFF).rows[0]).toMatchObject({ outcome: 'stop', fill: 105, test: -5 })
    const down = bars([
      [100, 100, 100],
      [100, 101, 94],
      [100, 100, 100],
    ])
    expect(exitTrial([short], down, OFF, pct(5)).rows[0]).toMatchObject({ outcome: 'target', fill: 95, test: 5 })
  })

  it('金额口径：每笔亏 3 元 = 数量 2 的 1.5 价差', () => {
    const { rows } = exitTrial([long()], path, money(3), OFF)
    // 止损价 98.5，第 2 根最低 97 碰到
    expect(rows[0]).toMatchObject({ outcome: 'stop', fill: 98.5, test: -3 - 1 })
  })

  it('未平仓不测，也不当 0 算', () => {
    const open = long({ open: true, exitBar: null, exitPrice: null })
    const out = exitTrial([open, long()], path, pct(2), OFF)
    expect(out.untested).toBe(1)
    expect(out.rows).toHaveLength(1)
    expect(out.rows[0]!.index).toBe(1)
  })
})

describe('exitTrial 性质', () => {
  const rand = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const world = (seed: number) => {
    const next = rand(seed)
    const n = 200
    let price = 100
    const rows: [number, number, number][] = []
    for (let i = 0; i < n; i += 1) {
      const open = price
      const close = open * (1 + (next() - 0.5) * 0.04)
      rows.push([open, Math.max(open, close) * (1 + next() * 0.01), Math.min(open, close) * (1 - next() * 0.01)])
      price = close
    }
    const trades: TrialTrade[] = []
    for (let at = 0; at + 8 < n; at += 9) {
      const side = next() > 0.5 ? 'long' : 'short'
      const entry = rows[at]![0]
      const exit = rows[at + 6]![0]
      const quantity = 1 + Math.floor(next() * 5)
      const gross = (side === 'long' ? exit - entry : entry - exit) * quantity
      trades.push({
        side,
        entryBar: at,
        exitBar: at + 6,
        entryPrice: entry,
        exitPrice: exit,
        quantity,
        pnl: gross - 0.3,
        open: false,
      })
    }
    return { b: bars(rows), trades }
  }

  it('止损止盈都关，或放到最松：每笔和合计都等于报告', () => {
    for (const seed of [1, 7, 42]) {
      const { b, trades } = world(seed)
      const report = trades.reduce((sum, trade) => sum + trade.pnl, 0)
      for (const [stop, target] of [
        [OFF, OFF],
        [pct(1e6), pct(1e6)],
        [money(1e12), money(1e12)],
      ] as const) {
        const { rows } = exitTrial(trades, b, stop, target)
        expect(rows.every((row) => row.outcome === 'kept')).toBe(true)
        expect(rows.reduce((sum, row) => sum + row.test, 0)).toBeCloseTo(report, 9)
        expect(trialSummary(rows).test.net).toBeCloseTo(report, 9)
      }
    }
  })

  it('没被碰到的笔保持实际；被碰到的笔，止损那笔不会比止损价更差（无跳空时）', () => {
    const { b, trades } = world(3)
    const { rows } = exitTrial(trades, b, pct(3), pct(3))
    for (const row of rows) if (row.outcome === 'kept') expect(row.test).toBe(row.actual)
    expect(rows.some((row) => row.outcome !== 'kept')).toBe(true)
  })

  it('止损越紧，被打掉的笔数不减', () => {
    const { b, trades } = world(5)
    let before = -1
    for (const value of [20, 10, 5, 2, 1, 0.5]) {
      const stopped = exitTrial(trades, b, pct(value), OFF).rows.filter((row) => row.outcome === 'stop').length
      expect(stopped).toBeGreaterThanOrEqual(before)
      before = stopped
    }
  })
})

describe('边界', () => {
  it('空交易、空行情、1 笔、全赚、全亏都不崩', () => {
    expect(exitTrial([], bars([]), pct(1), pct(1))).toEqual({ rows: [], untested: 0 })
    const empty = trialSummary([])
    expect(empty.actual.net).toBe(0)
    expect(empty.actual.winRate).toBeNull()
    expect(empty.actual.profitFactor).toBeNull()
    const one = exitTrial([long()], bars([]), pct(1), pct(1))
    expect(one.rows[0]!.outcome).toBe('kept')
    const wins = exitTrial([long(), long()], path, OFF, OFF).rows
    expect(trialSummary(wins).actual).toMatchObject({
      net: 38,
      winRate: 1,
      avgLoss: null,
      largestLoss: null,
      profitFactor: null,
    })
    const losses = exitTrial([long({ pnl: -5 }), long({ pnl: -3 })], path, OFF, OFF).rows
    expect(trialSummary(losses).actual).toMatchObject({
      net: -8,
      winRate: 0,
      avgWin: null,
      largestLoss: -5,
      maxDrawdown: -8,
    })
  })

  it('汇总：变了什么、帮了还是害了', () => {
    // 止损把一笔赚 19 的变成 -5（害了 24）
    const rows = exitTrial([long()], path, pct(2), OFF).rows
    const summary = trialSummary(rows)
    expect(summary.stop).toEqual({ trades: 1, helped: 0, hurt: 1, change: -24 })
    expect(summary.target.trades).toBe(0)
    expect(summary.kept.trades).toBe(0)
    expect(summary.test.net).toBe(-5)
    expect(summary.actual.net).toBe(19)
    expect(summary.curve.actual).toEqual([19])
    expect(summary.curve.test).toEqual([-5])
  })
})

describe('格子', () => {
  it('坐标轴：正数、升序、去重', () => {
    const { b, trades } = sample()
    expect(
      trialAxes(trades, b, 'percent').stops.every((value, at, all) => value > 0 && (at === 0 || value > all[at - 1]!)),
    ).toBe(true)
  })

  it('每一格 = 同一笔交易按那一组止损止盈试算的合计减实际', () => {
    const trades = [long(), long({ pnl: -5, exitPrice: 98 })]
    const cells = trialGrid(trades, path, 'percent', [2, 50], [10, 50])
    const direct = exitTrial(trades, path, pct(2), pct(10))
    expect(cells[0]![0]!.change).toBeCloseTo(
      direct.rows.reduce((sum, row) => sum + row.test - row.actual, 0),
      9,
    )
    expect(cells[1]![1]).toMatchObject({ change: 0, stopped: 0, targeted: 0 })
  })
})

function sample() {
  let seed = 11
  const next = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const rows: [number, number, number][] = []
  let price = 100
  for (let i = 0; i < 60; i += 1) {
    const open = price
    price = open * (1 + (next() - 0.5) * 0.05)
    rows.push([open, Math.max(open, price) * 1.004, Math.min(open, price) * 0.996])
  }
  const trades: TrialTrade[] = []
  for (let at = 0; at + 6 < 60; at += 6)
    trades.push({
      side: 'long',
      entryBar: at,
      exitBar: at + 5,
      entryPrice: rows[at]![0],
      exitPrice: rows[at + 5]![0],
      quantity: 1,
      pnl: rows[at + 5]![0] - rows[at]![0],
      open: false,
    })
  return { b: bars(rows), trades }
}
