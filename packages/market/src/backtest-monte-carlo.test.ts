// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  MC_SEED,
  mcCurve,
  mcMerge,
  mcPool,
  mcQuantile,
  mcRun,
  mcShares,
  mcSlice,
  mcSliceSize,
  mcSlices,
  MC_DRAWS,
  sequenceStat,
  type McTrade,
} from './backtest-monte-carlo.ts'

const trade = (pnl: number, side: 'long' | 'short' = 'long'): McTrade => ({ pnl, side })

describe('sequenceStat 手算', () => {
  const stat = (values: number[], statistic: 'profit' | 'drawdown') => {
    let next = 0
    return sequenceStat(values.length, () => values[next++]!, statistic)
  }
  it('累计盈亏就是合计', () => expect(stat([3, -5, 4], 'profit')).toBe(2))
  it('最大回撤：从 0 起算的峰谷差，≤ 0', () => {
    // 累计 3, -2, 2：峰 3，谷 -2，回撤 -5
    expect(stat([3, -5, 4], 'drawdown')).toBe(-5)
    expect(stat([1, 2, 3], 'drawdown')).toBe(0)
    expect(stat([-4, -1], 'drawdown')).toBe(-5)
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
    const parts = Array.from({ length: mcSlices(1000, base.trades) }, (_, index) => mcSlice(pool, base, index))
    expect(parts).toHaveLength(20)
    expect([...mcMerge(parts)]).toEqual([...mcRun(pool, base)])
    expect(mcSlices(1001, 10)).toBe(21)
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
  it('横轴是分位位置，0 到 100，纵轴升序', () => {
    const sorted = Float64Array.from({ length: 200 }, (_, i) => i - 100)
    const curve = mcCurve(sorted)
    expect(curve[0]).toEqual({ percent: 0, value: -100 })
    expect(curve.at(-1)).toEqual({ percent: 100, value: 99 })
    expect(curve.find((point) => point.percent === 50)!.value).toBe(0)
    expect(mcQuantile(sorted, 0.5)).toBe(0)
  })
  it('空给空', () => expect(mcCurve(new Float64Array())).toEqual([]))
})

describe('低于、等于、高于分开算（并列值不能当成分位）', () => {
  it('池 [-1, 1] 抽 2 笔：合计只有 -2、0、2，默认种子 1000 次里 0 占大头', () => {
    const sorted = mcRun([-1, 1], { simulations: 1000, trades: 2, seed: MC_SEED, statistic: 'profit' })
    const shares = mcShares(sorted, 0)
    expect(shares.below + shares.equal + shares.above).toBeCloseTo(1, 12)
    expect(shares.equal).toBeGreaterThan(0.4)
    expect(shares.below).toBeLessThan(0.35)
    expect(shares.above).toBeLessThan(0.35)
    // 分位法会说「50% 的模拟低于 0」，真实比例是 below
    expect(mcQuantile(sorted, 0.5)).toBe(0)
    expect(shares.below).not.toBeCloseTo(0.5, 1)
  })
  it('池 [0.1, -0.1] 与 [1, -1] 同一种子的三份比例相同：小数尾差不算盈亏', () => {
    const shares = (unit: number) =>
      mcShares(mcRun([unit, -unit], { simulations: 1000, trades: 10, seed: MC_SEED, statistic: 'profit' }), 0)
    expect(shares(0.1)).toEqual(shares(1))
    expect(shares(0.1)).toEqual({ below: 0.392, equal: 0.226, above: 0.382 })
  })
  it('手算：[1,2,2,3,5] 对 2 → 低于 1/5、等于 2/5、高于 2/5', () => {
    expect(mcShares(Float64Array.of(1, 2, 2, 3, 5), 2)).toEqual({ below: 0.2, equal: 0.4, above: 0.4 })
  })
  it('空给全 0；全相等全在 equal', () => {
    expect(mcShares(new Float64Array(), 1)).toEqual({ below: 0, equal: 0, above: 0 })
    expect(mcShares(Float64Array.of(4, 4, 4), 4)).toEqual({ below: 0, equal: 1, above: 0 })
  })
  it('随机：三份之和为 1，和直接数一致', () => {
    const next = (
      (seed) => () =>
        (seed = (seed * 48271) % 2147483647) / 2147483647
    )(5)
    for (let round = 0; round < 20; round += 1) {
      const values = Float64Array.from(
        { length: 1 + Math.floor(next() * 200) },
        () => Math.floor(next() * 7) - 3,
      ).sort()
      const probe = Math.floor(next() * 9) - 4
      const shares = mcShares(values, probe)
      expect(shares.below).toBeCloseTo(values.filter((v) => v < probe).length / values.length, 12)
      expect(shares.equal).toBeCloseTo(values.filter((v) => v === probe).length / values.length, 12)
      expect(shares.below + shares.equal + shares.above).toBeCloseTo(1, 12)
    }
  })
})

describe('一片的计算量有上限（主线程一次占用不能长）', () => {
  it('笔数少时一片 50 次；笔数多时一片少于 50 次，每片抽样总数不超过 MC_DRAWS', () => {
    expect(mcSliceSize(26)).toBe(50)
    expect(mcSliceSize(100_000)).toBe(1)
    for (const trades of [1, 10, 999, 1000, 5000, 20_000, 100_000, 3_000_000]) {
      const size = mcSliceSize(trades)
      expect(size).toBeGreaterThanOrEqual(1)
      expect(size).toBeLessThanOrEqual(50)
      if (size > 1) expect(size * trades).toBeLessThanOrEqual(MC_DRAWS)
    }
  })
  it('换了分片大小，分片算和一口气算仍逐位相同', () => {
    const pool = Array.from({ length: 300 }, (_, i) => ((i * 37) % 23) - 11)
    const base = { simulations: 130, trades: 4000, seed: MC_SEED, statistic: 'drawdown' as const }
    expect(mcSliceSize(4000)).toBeLessThan(50)
    const parts = Array.from({ length: mcSlices(base.simulations, base.trades) }, (_, i) => mcSlice(pool, base, i))
    expect(parts.reduce((n, part) => n + part.length, 0)).toBe(130)
    expect(Array.from(mcMerge(parts))).toEqual(Array.from(mcRun(pool, base)))
  })
  it('每次抽 10 万笔时每片只跑一次，并计入最后一笔亏损', () => {
    const base = { simulations: 1000, trades: 100_000, seed: MC_SEED, statistic: 'drawdown' as const }
    expect([...mcSlice([-1], base, 999)]).toEqual([-100_000])
    expect(mcSlice([-1], base, 1000)).toHaveLength(0)
  })
})
