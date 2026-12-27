// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { exitTrial, trialAxes, trialGrid, type TrialRule, type TrialTrade } from './backtest-exit-trial.ts'

const stop = { unit: 'percent', value: 5 } as const
const off = { unit: 'percent', value: null } as const
const base = {
  id: 0,
  side: 'long',
  entryBar: 0,
  entryPrice: 100,
  exitBar: 1,
  exitPrice: 110,
  quantity: 1,
  commission: 0,
  pnl: 10,
  open: false,
  pine: { order: 1, entry: [0, 100], exit: [0, 110] },
} satisfies TrialTrade
const bars = { open: [100, 110], high: [102, 111], low: [90, 80], close: [100, 100] }

describe('Pine 持仓区间', () => {
  it('收盘才买入，不用成交前的 90 止损', () => {
    const trade = { ...base, pine: { ...base.pine, entry: [4, 100] as const } }
    expect(exitTrial([trade], bars, stop, off).rows[0]).toMatchObject({ outcome: 'kept', test: 10 })
    expect(trialAxes([trade], bars, 'percent').stops).toEqual([])
  })
  it('开盘只平一半，余下的仍按跳空的开盘价止盈、止损', () => {
    const part = (exitBar: number, exitPrice: number, id: number) => ({
      ...base,
      id,
      exitBar,
      exitPrice,
      pnl: exitPrice - 100,
      pine: { ...base.pine, exit: [0, exitPrice] as const },
    })
    const total = (open: number, high: number, low: number, sl: TrialRule, tp: TrialRule) =>
      exitTrial(
        [part(1, open, 0), part(2, 120, 1)],
        { open: [100, open, 120], high: [100, high, 120], low: [100, low, 120], close: [100, 100, 120] },
        sl,
        tp,
      ).rows.reduce((sum, row) => sum + row.test, 0)
    expect(total(106, 110, 90, stop, stop)).toBe(12)
    expect(total(94, 110, 93, { unit: 'money', value: 10 }, off)).toBe(-12)
  })
  it('盘中突破后只计算剩余行情', () => {
    const trade = { ...base, pine: { ...base.pine, entry: [2, 100] as const } }
    const path = { ...bars, open: [96, 110], high: [110, 111] }
    expect(exitTrial([trade], path, stop, off).rows[0]?.test).toBe(10)
    expect(exitTrial([trade], { ...path, close: [94, 100] }, stop, off).rows[0]?.test).toBe(-5)
  })
  it('离场根跌到 90 前先过 95', () => {
    const trade = { ...base, exitPrice: 90, pnl: -10, pine: { ...base.pine, exit: [2, 90] as const } }
    const path = { open: [100, 100], high: [100, 101], low: [100, 89], close: [100, 90] }
    expect(exitTrial([trade], path, stop, off).rows[0]).toMatchObject({ outcome: 'stop', fill: 95, test: -5 })
    expect(trialGrid([trade], path, 'percent', [5], [10])[0]?.[0]).toMatchObject({ change: 5, stopped: 1 })
  })
  it('分两次平仓仍按开仓两股止损 10', () => {
    const trade = { ...base, exitBar: 2, exitPrice: 120, pnl: 20, pine: { ...base.pine, exit: [0, 120] as const } }
    const path = {
      open: [100, 94, 120, 120],
      high: [100, 94, 120, 120],
      low: [100, 94, 120, 120],
      close: [100, 94, 120, 120],
    }
    const money = { unit: 'money', value: 10 } as const
    const split = [trade, { ...trade, id: 1, exitBar: 3 }]
    expect(exitTrial(split, path, money, off).rows).toMatchObject([{ test: -12, actual: 40, exitBar: 1 }])
    expect(exitTrial([{ ...trade, quantity: 2, pnl: 40 }], path, money, off).rows[0]?.test).toBe(-12)
    expect(
      exitTrial([trade, { ...trade, id: 1, pine: { ...trade.pine, order: 2 } }], path, money, off).rows.map(
        (r) => r.test,
      ),
    ).toEqual([20, 20])
  })
  it('先在 96 减半，随后跌到 94 只剩一股，不再触发两股的金额线', () => {
    const path = { open: [100, 100, 120], high: [100, 101, 120], low: [100, 94, 120], close: [100, 95, 120] }
    const first = { ...base, exitPrice: 96, pnl: -4, pine: { ...base.pine, exit: [2, 96] as const } }
    const last = {
      ...base,
      id: 1,
      exitBar: 2,
      exitPrice: 120,
      pnl: 20,
      pine: { ...base.pine, exit: [0, 120] as const },
    }
    expect(exitTrial([first, last], path, { unit: 'money', value: 10 }, off).rows).toMatchObject([
      { outcome: 'kept', test: 16 },
    ])
  })
  it('尚未平仓的余量参与定线，不把浮盈算进已平结果', () => {
    const open = { ...base, id: 1, exitBar: null, exitPrice: null, open: true, pine: { ...base.pine, exit: null } }
    const path = { ...bars, low: [94, 80] }
    expect(exitTrial([base, open], path, { unit: 'money', value: 10 }, off)).toMatchObject({
      untested: 1,
      rows: [{ actual: 10, test: -5 }],
    })
  })
  it('下一根开盘进出仍算进场根、排除出场根', () => {
    expect(exitTrial([base], bars, stop, off).rows[0]?.test).toBe(-5)
    expect(exitTrial([base], { ...bars, low: [99, 80] }, stop, off).rows[0]?.test).toBe(10)
  })
  it('盘中离场与对侧试算线先后不明，保留较差结果并计数', () => {
    const path = { open: [100, 100], high: [100, 106], low: [100, 90], close: [100, 100] }
    const up = { ...base, exitPrice: 105, pnl: 5, pine: { ...base.pine, exit: [1, 105] as const } }
    const down = { ...base, exitPrice: 95, pnl: -5, pine: { ...base.pine, exit: [2, 95] as const } }
    expect(exitTrial([up], path, stop, off)).toMatchObject({ worstCase: 1, rows: [{ test: -5 }] })
    expect(exitTrial([down], path, off, stop)).toMatchObject({ worstCase: 1, rows: [{ test: -5 }] })
  })
})
