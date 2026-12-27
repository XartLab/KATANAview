// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MC_SEED,
  mcCurve,
  mcMerge,
  mcPool,
  mcQuantile,
  mcRun,
  mcSlice,
  mcSlices,
  sequenceStat,
  type McTrade,
} from './backtest-monte-carlo.ts'

const trade = (pnl: number, side: 'long' | 'short' = 'long'): McTrade => ({ pnl, side })

describe('sequenceStat 手算', () => {
  it('累计盈亏就是合计', () => expect(sequenceStat([3, -5, 4], 'profit')).toBe(2))
  it('最大回撤：从 0 起算的峰谷差，≤ 0', () => {
    // 累计 3, -2, 2：峰 3，谷 -2，回撤 -5
    expect(sequenceStat([3, -5, 4], 'drawdown')).toBe(-5)
    expect(sequenceStat([1, 2, 3], 'drawdown')).toBe(0)
    expect(sequenceStat([-4, -1], 'drawdown')).toBe(-5)
  })
})

describe('mcPool 筛选', () => {
  const all = [trade(10), trade(-4, 'short'), trade(6), trade(-2), trade(0, 'short')]
  it('默认全要', () => {
    expect(mcPool(all, { results: 'all', side: 'all', dropWinPct: 0, dropLossPct: 0 })).toEqual([10, -4, 6, -2, 0])
  })
  it('只看赢、只看亏、只看做空', () => {
    const f = { side: 'all', dropWinPct: 0, dropLossPct: 0 } as const
    expect(mcPool(all, { ...f, results: 'wins' })).toEqual([10, 6])
    expect(mcPool(all, { ...f, results: 'losses' })).toEqual([-4, -2])
    expect(mcPool(all, { ...f, results: 'all', side: 'short' })).toEqual([-4, 0])
  })
  it('去掉盈利极端值 50%：赢的两笔去掉最大的一笔', () => {
    expect(mcPool(all, { results: 'all', side: 'all', dropWinPct: 50, dropLossPct: 0 })).toEqual([-4, 6, -2, 0])
  })
  it('去掉亏损极端值 50%：亏的两笔去掉最大的一笔', () => {
    expect(mcPool(all, { results: 'all', side: 'all', dropWinPct: 0, dropLossPct: 50 })).toEqual([10, 6, -2, 0])
  })
})

describe('mcRun', () => {
  const pool = Array.from({ length: 60 }, (_, i) => (i % 3 === 0 ? -4 : 3) + (i % 7) * 0.1)
  const base = { simulations: 1000, trades: pool.length, seed: MC_SEED, statistic: 'profit' } as const

  it('种子相同，结果逐位相同；换种子不同', () => {
    const a = mcRun(pool, base)
    const b = mcRun(pool, base)
    expect([...a]).toEqual([...b])
    expect([...mcRun(pool, { ...base, seed: MC_SEED + 1 })]).not.toEqual([...a])
  })

  it('分片算和一口气算逐位相同（界面分片让出主线程）', () => {
    const parts = Array.from({ length: mcSlices(1000) }, (_, index) => mcSlice(pool, base, index))
    expect(parts).toHaveLength(20)
    expect([...mcMerge(parts)]).toEqual([...mcRun(pool, base)])
    expect(mcSlices(1001)).toBe(21)
    expect(mcSlice(pool, { ...base, simulations: 1001 }, 20)).toHaveLength(1)
  })

  it('次数对、升序', () => {
    const out = mcRun(pool, base)
    expect(out).toHaveLength(1000)
    for (let i = 1; i < out.length; i += 1) expect(out[i]!).toBeGreaterThanOrEqual(out[i - 1]!)
  })

  it('笔数不变时，累计盈亏的中位数接近实际合计', () => {
    const out = mcRun(pool, base)
    const actual = pool.reduce((sum, value) => sum + value, 0)
    const spread = mcQuantile(out, 0.95) - mcQuantile(out, 0.05)
    expect(Math.abs(mcQuantile(out, 0.5) - actual)).toBeLessThan(spread / 3)
  })

  it('每次抽的笔数多，累计盈亏的中位数按笔数成比例', () => {
    const half = mcQuantile(mcRun(pool, { ...base, trades: 30 }), 0.5)
    const double = mcQuantile(mcRun(pool, { ...base, trades: 120 }), 0.5)
    expect(double).toBeGreaterThan(half)
  })

  it('全赚没有亏的模拟；全亏没有赚的；回撤全赚为 0', () => {
    const wins = mcRun([1, 2, 3], base)
    expect(wins[0]!).toBeGreaterThan(0)
    expect([...mcRun([1, 2, 3], { ...base, statistic: 'drawdown' })].every((value) => value === 0)).toBe(true)
    const losses = mcRun([-1, -2], base)
    expect(losses.at(-1)!).toBeLessThan(0)
  })

  it('空、1 笔、0 次、笔数 0 都不崩', () => {
    expect(mcRun([], base)).toHaveLength(0)
    expect(mcRun([5], { ...base, trades: 3 }).every((value) => value === 15)).toBe(true)
    expect(mcRun([5], { ...base, simulations: 0 })).toHaveLength(0)
    expect([...mcRun([5, 6], { ...base, trades: 0 })].every((value) => value === 0)).toBe(true)
  })
})

describe('曲线', () => {
  it('横轴是低于该值的模拟占几成：0 到 100，纵轴升序', () => {
    const sorted = Float64Array.from({ length: 200 }, (_, i) => i - 100)
    const curve = mcCurve(sorted)
    expect(curve[0]).toEqual({ percent: 0, value: -100 })
    expect(curve.at(-1)).toEqual({ percent: 100, value: 99 })
    expect(curve.find((point) => point.percent === 50)!.value).toBe(0)
    expect(mcQuantile(sorted, 0.5)).toBe(0)
  })
  it('空给空', () => expect(mcCurve(new Float64Array())).toEqual([]))
})
