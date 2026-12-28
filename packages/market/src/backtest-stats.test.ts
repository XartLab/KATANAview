// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  benchmarkCurve,
  buyAndHold,
  curveStats,
  dailyReturns,
  MIN_SAMPLE_HELD_DAYS,
  MIN_SAMPLE_TRADES,
  reportStats,
  riskStats,
  sampleSize,
  segmentStats,
  splitBar,
} from './backtest-stats'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 2) // 周一
const days = (count: number) => Array.from({ length: count }, (_, index) => T0 + index * DAY)

describe('收益序列与风险读数', () => {
  it('R1：每个交易日一个收益，同一天的几根取最后一根；第一天对着初始资金', () => {
    const times = [T0 + 1_000, T0 + 2_000, T0 + DAY + 1_000, T0 + 2 * DAY + 1_000]
    expect(dailyReturns(times, [1010, 1100, 990, 1089], 1000)).toEqual([
      1100 / 1000 - 1,
      990 / 1100 - 1,
      1089 / 990 - 1,
    ])
  })

  it('R4–R6：夏普、索提诺与年化，对着手算的数', () => {
    // 4 个日收益，一年按 252 期，无风险利率 0 时：mean = 0.01，样本标准差 = √(Σ(r−0.01)²/3)。
    const returns = [0.02, 0, 0.03, -0.01]
    const stats = riskStats(returns, 1.0404, 252, 0)
    const mean = 0.01
    const deviation = Math.sqrt((0.01 ** 2 + 0.01 ** 2 + 0.02 ** 2 + 0.02 ** 2) / 3)
    expect(stats.sharpe).toBeCloseTo((mean / deviation) * Math.sqrt(252), 10)
    // 下行偏差：只有 −0.01 在 0 以下，分母是全部 4 期：√(0.0001/4)。
    expect(stats.sortino).toBeCloseTo((mean / Math.sqrt(0.0001 / 4)) * Math.sqrt(252), 10)
    expect(stats.annualReturn).toBeCloseTo(1.0404 ** (252 / 4) - 1, 10)
    expect(stats.periods).toBe(4)
  })

  it('无风险利率折成每期再减：2% 年化、252 期，夏普比 0% 时低', () => {
    const returns = [0.02, 0, 0.03, -0.01]
    const rf = 1.02 ** (1 / 252) - 1
    const high = riskStats(returns, 1.0404, 252, 2)
    const zero = riskStats(returns, 1.0404, 252, 0)
    expect(high.sharpe!).toBeLessThan(zero.sharpe!)
    const deviation = Math.sqrt((0.01 ** 2 + 0.01 ** 2 + 0.02 ** 2 + 0.02 ** 2) / 3)
    expect(high.sharpe).toBeCloseTo(((0.01 - rf) / deviation) * Math.sqrt(252), 10)
  })

  it('不到 2 个收益、没有波动、没有下行：夏普与索提诺是 null，不写 0', () => {
    expect(riskStats([0.01], 1.01, 252, 2)).toMatchObject({ sharpe: null, sortino: null })
    expect(riskStats([0.01, 0.01, 0.01], 1.03, 252, 0).sharpe).toBeNull()
    expect(riskStats([0.01, 0.02], 1.03, 252, 0).sortino).toBeNull()
    expect(riskStats([], 1, 252, 0).annualReturn).toBeNull()
    expect(riskStats([-1, -1], 0, 252, 0).annualReturn).toBeNull()
  })

  it('R7：买入持有按第一根开盘折算；基准按第一个有值的收盘折算，之前是 null', () => {
    expect(buyAndHold(10, [11, 9, 12], 1000)).toEqual([1100, 900, 1200])
    expect(benchmarkCurve([null, 4000, 4400, 3600], 1000)).toEqual([null, 1000, 1100, 900])
    expect(benchmarkCurve([null, null], 1000)).toEqual([null, null])
  })

  it('curveStats：基准曲线的总收益对着初始资金、夏普从有值的那天起算', () => {
    const times = days(4)
    const stats = curveStats(times, [null, 1000, 1100, 1210], 1000, 252, 0, 'first')
    expect(stats.totalReturn).toBeCloseTo(0.21, 10)
    // 第一个有值的收盘当起点，那一天没有收益：只有后两天的 +10%、+10%。
    expect(stats.periods).toBe(2)
    expect(stats.annualReturn).toBeCloseTo(1.21 ** (252 / 2) - 1, 6)
    // 买入持有第一天对着初始资金。
    expect(curveStats(times, [1100, 1210, 1210, 1331], 1000, 252, 0, 'initial').periods).toBe(4)
    expect(curveStats(times, [null, null, null, null], 1000, 252, 0, 'first').totalReturn).toBeNull()
  })

  it('R8：交易笔数与有持仓的天数（进场日到出场日含两端，重叠的日子算一天，未平的到最后一根）；低于下限标 low', () => {
    const times = days(40)
    // 第 2–4 天一笔（3 天）、第 4–5 天一笔（和上一笔重叠第 4 天）、第 10 天进场未平到最后（30 天）。
    const sample = sampleSize(times, [
      { entryBar: 1, exitBar: 3 },
      { entryBar: 3, exitBar: 4 },
      { entryBar: 9, exitBar: null },
    ])
    expect(sample).toEqual({ trades: 3, heldDays: 3 + 1 + 31, low: true })
  })

  it('R8：周五到周一只数真实观测到的两个交易日；同一天的分钟线与重复交易都只算一天', () => {
    const friday = Date.UTC(2025, 10, 7, 1)
    const monday = Date.UTC(2025, 10, 10, 1)
    expect(sampleSize([friday, monday], [{ entryBar: 0, exitBar: 1 }])).toMatchObject({ trades: 1, heldDays: 2 })
    // 同一天两根分钟线，重叠的两笔交易：仍只数一天。
    const intraday = [friday + 3_600_000, friday + 7_200_000, monday]
    expect(
      sampleSize(intraday, [
        { entryBar: 0, exitBar: 1 },
        { entryBar: 0, exitBar: 2 },
      ]),
    ).toMatchObject({ trades: 2, heldDays: 2 })
  })

  it('R8：笔数和持仓天数都够才不算低；有一项不够就是低；没有交易是 0 笔 0 天', () => {
    const times = days(100)
    const many = Array.from({ length: MIN_SAMPLE_TRADES }, (_, at) => ({ entryBar: at * 3, exitBar: at * 3 + 1 }))
    expect(sampleSize(times, many)).toMatchObject({
      trades: MIN_SAMPLE_TRADES,
      heldDays: MIN_SAMPLE_TRADES * 2,
      low: false,
    })
    expect(sampleSize(times, many.slice(0, MIN_SAMPLE_TRADES - 1)).low).toBe(true)
    // 笔数够、持仓天数不够：同一天进出 30 笔（只占 1 天）。
    const sameDay = Array.from({ length: MIN_SAMPLE_TRADES }, () => ({ entryBar: 0, exitBar: 0 }))
    expect(sampleSize(times, sameDay)).toMatchObject({ trades: MIN_SAMPLE_TRADES, heldDays: 1, low: true })
    expect(MIN_SAMPLE_HELD_DAYS).toBeGreaterThan(1)
    expect(sampleSize(times, [])).toEqual({ trades: 0, heldDays: 0, low: true })
  })
})

describe('样本内外两段的读数', () => {
  const trade = (entryBar: number, exitBar: number | null, pnl: number) => ({
    entryBar,
    exitBar,
    pnl,
    commission: 0,
    open: exitBar === null,
  })
  const run = {
    times: [0, 1, 2, 3, 4, 5].map((day) => day * 86_400_000),
    equity: [100, 110, 105, 120, 90, 96],
    trades: [trade(0, 1, 10), trade(2, 4, -20), trade(5, null, 6)],
    initialCapital: 100,
  }
  const basis = { perYear: 365, riskFreePercent: 2, daily: true }

  it('两段盈亏相加是整段；跨过切分点的交易算在平仓那一段；回撤从段前权益起算', () => {
    const [inSample, outSample, whole] = [
      segmentStats(run, 0, 3, basis),
      segmentStats(run, 3, 6, basis),
      segmentStats(run, 0, 6, basis),
    ]
    expect([inSample.profit, outSample.profit, whole.profit]).toEqual([5, -9, -4])
    expect([inSample.trades, outSample.trades, whole.trades]).toEqual([1, 1, 2])
    expect(inSample).toMatchObject({ maxDrawdown: -5, winRate: 1, profitFactor: null })
    expect(outSample).toMatchObject({ maxDrawdown: -30, maxDrawdownRate: -0.25, winRate: 0, profitFactor: 0 })
    expect(outSample.returnRate).toBeCloseTo(96 / 105 - 1, 12)
  })

  it('整段的读数跟报告用的 reportStats、riskStats 是同一个数', () => {
    const whole = segmentStats(run, 0, 6, basis)
    const report = reportStats(run.trades, run.equity, 100)
    expect(whole).toMatchObject({
      maxDrawdown: report.maxDrawdown,
      profitFactor: report.profitFactor,
      winRate: report.winRate,
      trades: report.count,
      sharpe: riskStats(dailyReturns(run.times, run.equity, 100), 0.96, 365, 2).sharpe,
    })
    expect(segmentStats(run, 0, 6, { ...basis, daily: false }).sharpe).toBeNull()
  })

  it('按七三切，段前权益不为正时不给比例', () => {
    expect([splitBar(10), splitBar(1), splitBar(0)]).toEqual([7, 0, 0])
    expect(segmentStats({ ...run, equity: [100, 0, 5] }, 2, 3, basis).returnRate).toBeNull()
  })
})
