// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  exitTrial,
  trialAxes,
  trialGrid,
  trialSummary,
  type TrialBars,
  type TrialFill,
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
  id: 0,
  side: 'long',
  entryBar: 1,
  exitBar: 4,
  entryPrice: 100,
  exitPrice: 110,
  quantity: 2,
  // 毛利 (110-100)*2 = 20，费用 1
  commission: 1,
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
    const trade = long({ entryBar: 0, exitBar: 2, exitPrice: 90, quantity: 1, commission: 0, pnl: -10 })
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
      id: 0,
      side: 'short',
      entryBar: 1,
      exitBar: 2,
      entryPrice: 100,
      exitPrice: 100,
      quantity: 1,
      commission: 0,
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
        id: trades.length,
        side,
        entryBar: at,
        exitBar: at + 6,
        entryPrice: entry,
        exitPrice: exit,
        quantity,
        commission: 0.3,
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
    expect(exitTrial([], bars([]), pct(1), pct(1))).toEqual({ rows: [], untested: 0, worstCase: 0 })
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
      id: trades.length,
      side: 'long',
      entryBar: at,
      exitBar: at + 5,
      entryPrice: rows[at]![0],
      exitPrice: rows[at + 5]![0],
      quantity: 1,
      commission: 0,
      pnl: rows[at + 5]![0] - rows[at]![0],
      open: false,
    })
  return { b: bars(rows), trades }
}

// ---- 分批买卖：按成交逐步走（审查 1、2）----
const fill = (
  bar: number,
  side: 'buy' | 'sell',
  qty: number,
  price: number,
  role: 'entry' | 'exit',
  trade = 0,
): TrialFill => ({
  bar,
  side,
  qty,
  price,
  role,
  trade,
})

describe('分批买入：只用到那时为止的持仓', () => {
  // 100 买 1 份，下一根 120 再买 1 份，第 3 根 126 平掉 2 份。
  const b = bars([
    [100, 100, 100],
    [120, 121, 119],
    [126, 127, 125],
    [126, 126, 126],
  ])
  const t: TrialTrade = {
    id: 0,
    side: 'long',
    entryBar: 0,
    exitBar: 3,
    entryPrice: 110,
    exitPrice: 126,
    quantity: 2,
    commission: 0,
    pnl: 32,
    open: false,
  }
  const fills = [fill(0, 'buy', 1, 100, 'entry'), fill(1, 'buy', 1, 120, 'entry'), fill(3, 'sell', 2, 126, 'exit')]

  it('第一根只持有 1 份、均价 100：止损 5% 在 95，那根价格一直是 100，不触发', () => {
    const { rows } = exitTrial([t], b, pct(5), OFF, { fills })
    expect(rows[0]).toMatchObject({ outcome: 'kept', test: 32 })
  })

  it('第二根加仓后均价 110，最低 104 触发 104.5 的止损', () => {
    const dip = bars([
      [100, 100, 100],
      [120, 121, 104],
      [126, 127, 125],
      [126, 126, 126],
    ])
    const { rows } = exitTrial([t], dip, pct(5), OFF, { fills })
    // 第二根：持有 2 份、均价 110，止损 104.5，最低 104 触发，按 104.5 平 2 份：(209 - 220) = -11
    expect(rows[0]).toMatchObject({ outcome: 'stop', exitBar: 1, fill: 104.5, test: -11 })
  })
})

describe('分批卖出：已卖出的部分按真实成交记账，剩下的才试算', () => {
  // 100 买 3 份；第 2 根 110 卖 1 份，第 4 根 90 卖 1 份（开盘 90 跳空），第 6 根 105 卖最后 1 份。
  const b = bars([
    [100, 100, 100],
    [100, 101, 99],
    [110, 111, 109],
    [100, 101, 96],
    [90, 91, 89],
    [105, 105, 105],
    [105, 105, 105],
  ])
  const t: TrialTrade = {
    id: 7,
    side: 'long',
    entryBar: 0,
    exitBar: 6,
    entryPrice: 100,
    exitPrice: 101.666,
    quantity: 3,
    commission: 0,
    pnl: 5,
    open: false,
  }
  const fills = [
    fill(0, 'buy', 3, 100, 'entry', 7),
    fill(2, 'sell', 1, 110, 'exit', 7),
    fill(4, 'sell', 1, 90, 'exit', 7),
    fill(6, 'sell', 1, 105, 'exit', 7),
  ]
  it('止损 5%：第 4 根开盘跳空在 95 之下，剩下 2 份按开盘 90 平；已卖的 +10 保留，合计 -10', () => {
    const { rows } = exitTrial([t], b, pct(5), OFF, { fills })
    expect(rows[0]).toMatchObject({ outcome: 'stop', exitBar: 4, fill: 90, actual: 5, test: -10 })
  })
  it('别的交易的成交不混进来', () => {
    const noise = [...fills, fill(1, 'sell', 5, 50, 'exit', 8)]
    expect(exitTrial([t], b, pct(5), OFF, { fills: noise }).rows[0]!.test).toBe(-10)
  })
  it('减仓再加仓按剩余均价定线，已实现盈亏、整笔手续费和资金费各计一次', () => {
    const trade = long({ entryBar: 0, exitBar: 3, entryPrice: 320 / 3, exitPrice: 350 / 3, quantity: 3, pnl: 29.5 })
    const path = bars([
      [100, 100, 100],
      [110, 110, 110],
      [120, 120, 104],
      [120, 120, 120],
    ])
    const options = {
      fills: [
        fill(0, 'buy', 2, 100, 'entry'),
        fill(1, 'sell', 1, 110, 'exit'),
        fill(2, 'buy', 1, 120, 'entry'),
        fill(3, 'sell', 2, 120, 'exit'),
      ],
      charges: [
        { trade: 0, amount: 0.75 },
        { trade: 0, amount: -0.25 },
        { trade: 7, amount: 12 },
      ],
      tick: 0.01,
    }
    expect(exitTrial([trade], path, pct(5), OFF, options).rows[0]).toMatchObject({
      outcome: 'stop',
      exitBar: 2,
      fill: 104.5,
      test: -1.5,
    })
    expect(trialAxes([trade], path, 'money', options)).toEqual({ stops: [12], targets: [20] })
    expect(trialGrid([trade], path, 'money', [11], [30], options)[0]![0]).toMatchObject({ stopped: 1, change: -31 })
  })
})

describe('价格先按最小跳动取整再比较（审查 3）', () => {
  it('4.60 买 100 股，止损 5% 的价是 4.37：进场根最低 4.37 就是碰到，同根最高 4.83 也碰到止盈，按先止损', () => {
    const b = bars([
      [4.6, 4.83, 4.37],
      [4.6, 4.6, 4.6],
    ])
    const t: TrialTrade = {
      id: 0,
      side: 'long',
      entryBar: 0,
      exitBar: 1,
      entryPrice: 4.6,
      exitPrice: 4.6,
      quantity: 100,
      commission: 0,
      pnl: 0,
      open: false,
    }
    const { rows } = exitTrial([t], b, pct(5), pct(5), { tick: 0.01 })
    expect(rows[0]).toMatchObject({ outcome: 'stop', fill: 4.37, test: -23 })
  })
  it('任意均价和百分比：恰好半跳一律进到上一跳', () => {
    // 18.24 买 100、18.83 加 200：均价 18.633333…，5% 止盈正好 19.565
    const average = (18.24 * 100 + 18.83 * 200) / 300
    for (const [entryPrice, high] of [
      [average, 19.56],
      [average, 19.57],
    ] as const) {
      const t: TrialTrade = {
        id: 0,
        side: 'long',
        entryBar: 0,
        exitBar: 1,
        entryPrice,
        exitPrice: 18,
        quantity: 300,
        commission: 0,
        pnl: (18 - average) * 300,
        open: false,
      }
      const b = bars([
        [18.24, high, 18.24],
        [18, 18, 18],
      ])
      const { rows } = exitTrial([t], b, { unit: 'percent', value: null }, pct(5), { tick: 0.01 })
      expect(rows[0]!.outcome === 'target').toBe(high === 19.57)
    }
  })
  it('半跳向上取整，1.00 的 0.5% 止盈须到 1.01 才成交', () => {
    const trade = long({ entryBar: 0, exitBar: 2, entryPrice: 1, exitPrice: 1, quantity: 1, commission: 0, pnl: 0 })
    const path = bars([
      [1, 1, 1],
      [1, 1.01, 1],
      [1, 1, 1],
    ])
    expect(exitTrial([trade], path, OFF, pct(0.5), { tick: 0.01 }).rows[0]).toMatchObject({
      exitBar: 1,
      fill: 1.01,
      test: 0.01,
    })
  })
})

describe('开盘就越过止盈或止损：按开盘价成交（开盘价先于高低价，不是缺陷）', () => {
  const up = bars([
    [100, 100, 100],
    [106, 108, 94],
    [100, 100, 100],
  ])
  const t = long({ entryBar: 0, exitBar: 2, exitPrice: 100, quantity: 1, commission: 0, pnl: 0 })
  it('开盘 106 已越过止盈 105：按开盘 +6，哪怕同一根最低 94 也碰到止损 95', () => {
    expect(exitTrial([t], up, pct(5), pct(5)).rows[0]).toMatchObject({ outcome: 'target', fill: 106, test: 6 })
    expect(exitTrial([{ ...t, side: 'short' }], up, pct(5), pct(5)).rows[0]).toMatchObject({
      outcome: 'stop',
      fill: 106,
      test: -6,
    })
  })
  it('开盘 94 已越过止损：按开盘 -6', () => {
    const down = bars([
      [100, 100, 100],
      [94, 108, 94],
      [100, 100, 100],
    ])
    expect(exitTrial([t], down, pct(5), pct(5)).rows[0]).toMatchObject({ outcome: 'stop', fill: 94, test: -6 })
    expect(exitTrial([{ ...t, side: 'short' }], down, pct(5), pct(5)).rows[0]).toMatchObject({
      outcome: 'target',
      fill: 94,
      test: 6,
    })
  })
})

describe('随机加减仓', () => {
  const rand = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
  const world = (seed: number) => {
    const next = rand(seed)
    let price = 100
    const rows: [number, number, number][] = []
    for (let i = 0; i < 300; i += 1) {
      const open = price
      price = open * (1 + (next() - 0.5) * 0.05)
      rows.push([open, Math.max(open, price) * 1.004, Math.min(open, price) * 0.996])
    }
    const trades: TrialTrade[] = []
    const fills: TrialFill[] = []
    for (let at = 0; at + 14 < 300; at += 15) {
      const id = trades.length
      const side = next() > 0.5 ? 'long' : 'short'
      const [enter, leave] = side === 'long' ? (['buy', 'sell'] as const) : (['sell', 'buy'] as const)
      let held = 0
      let buyValue = 0
      let sellValue = 0
      let entered = 0
      const add = (bar: number, role: 'entry' | 'exit', qty: number) => {
        const price = rows[bar]![0]
        fills.push(fill(bar, role === 'entry' ? enter : leave, qty, price, role, id))
        if (role === 'entry') {
          held += qty
          buyValue += qty * price
          entered += qty
        } else {
          held -= qty
          sellValue += qty * price
        }
      }
      add(at, 'entry', 2)
      if (next() > 0.4) add(at + 2, 'entry', 1 + Math.floor(next() * 3))
      if (next() > 0.4) add(at + 5, 'exit', 1)
      if (next() > 0.5) add(at + 7, 'entry', 1)
      if (next() > 0.5) add(at + 9, 'exit', 1)
      add(at + 12, 'exit', held)
      const gross = side === 'long' ? sellValue - buyValue : buyValue - sellValue
      trades.push({
        id,
        side,
        entryBar: at,
        exitBar: at + 12,
        entryPrice: buyValue / entered,
        exitPrice: sellValue / entered,
        quantity: entered,
        commission: 0.3,
        pnl: gross - 0.3,
        open: false,
      })
    }
    return { b: bars(rows), trades, fills }
  }

  it('止损止盈都关或放到最松：逐笔等于报告', () => {
    for (const seed of [2, 9, 31]) {
      const { b, trades, fills } = world(seed)
      for (const [stop, target] of [
        [OFF, OFF],
        [pct(1e6), pct(1e6)],
        [money(1e12), money(1e12)],
      ] as const) {
        const { rows } = exitTrial(trades, b, stop, target, { fills, tick: 0.01 })
        expect(rows).toHaveLength(trades.length)
        for (const row of rows) {
          expect(row.outcome).toBe('kept')
          expect(row.test).toBe(trades[row.index]!.pnl)
        }
      }
    }
  })

  it('任一时刻不使用之后的成交：截去触发后的成交、改写后续 K 线，触发和试算盈亏不变', () => {
    let checked = 0
    for (const seed of [4, 11, 23]) {
      const { b, trades, fills } = world(seed)
      const base = exitTrial(trades, b, pct(2), pct(3), { fills })
      for (const row of base.rows) {
        if (row.outcome === 'kept') continue
        const trade = trades[row.index]!
        const moved = fills.filter((f) => f.trade === trade.id && f.bar <= row.exitBar)
        const open = Array.from(b.open, (v, i) => (i > row.exitBar ? v * 1.2 : v))
        const high = Array.from(b.high, (v, i) => (i > row.exitBar ? v * 1.2 : v))
        const low = Array.from(b.low, (v, i) => (i > row.exitBar ? v * 1.2 : v))
        const after = exitTrial([trade], { open, high, low }, pct(2), pct(3), { fills: moved })
        const row2 = after.rows[0]!
        expect(row2).toMatchObject({ outcome: row.outcome, exitBar: row.exitBar, fill: row.fill })
        expect(row2.test).toBeCloseTo(row.test, 9)
        checked += 1
      }
    }
    expect(checked).toBeGreaterThan(5)
  })
})
