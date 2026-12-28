// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { analyze, periodsPerYear } from './analysis-model'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 2)
const times = [0, 1, 2, 3].map((index) => T0 + index * DAY)
const run = {
  times,
  initialCapital: 1000,
  prices: { firstOpen: 10, closes: [11, 12, 11, 12] },
  benchmarkSymbol: '000300.XSHG',
  calendar: 'cn' as const,
}

describe('策略、买入持有与沪深 300 的读数', () => {
  it('R3：A 股一年的期数按交易日历数（2025 年 243 天：休市日 12 个工作日之外的）；全天候的取 365，其余 252，都不看 K 线落在星期几', () => {
    // 2025 年：工作日 261 天，休市日历里落在工作日的有 18 个（元旦、春节、清明、劳动节、端午、国庆中秋）。
    expect(periodsPerYear('cn', Date.UTC(2025, 5, 3))).toBe(261 - 18)
    expect(periodsPerYear('weekdays', T0)).toBe(252)
    expect(periodsPerYear('always', T0)).toBe(365)
  })

  it('无成交或权益全平时不把无风险利率算成策略风险，往返本金仍计入波动', () => {
    const trades = [{ entryBar: 0, exitBar: 3 }]
    const equity = [1000, 1050, 950, 1000]
    const flat = analyze(run, { equity: times.map(() => 1000), trades }, 2)
    expect(flat.strategy).toMatchObject({ sharpe: null, sortino: null, totalReturn: 0 })
    expect(flat.buyHold?.reading.sortino).toBeTypeOf('number')
    expect(analyze(run, { equity, trades: [] }, 2).strategy).toMatchObject({ sharpe: null, sortino: null })
    const roundTrip = analyze(run, { equity, trades }, 2).strategy
    expect(roundTrip.sharpe).toBeTypeOf('number')
    expect(roundTrip.sortino).toBeTypeOf('number')
  })

  it('全平容差随本金缩放，保留真实的小幅波动', () => {
    for (const initialCapital of [0.001, 1e9]) {
      const reading = (delta: number) =>
        analyze(
          { ...run, initialCapital },
          {
            equity: [1, 1 + delta, 1, 1].map((v) => v * initialCapital),
          },
          2,
        ).strategy
      expect(reading(Number.EPSILON)).toMatchObject({ sharpe: null, sortino: null })
      expect(reading(1e-9).sharpe).toBeTypeOf('number')
    }
  })

  it('策略区间收益按权益算；买入持有按第一根开盘折算', () => {
    const result = analyze(run, { equity: [1000, 1050, 1100, 1200] }, 2)
    expect(result.strategy.totalReturn).toBeCloseTo(0.2)
    expect(result.strategy.periods).toBe(4)
    expect(result.buyHold?.curve).toEqual([1100, 1200, 1100, 1200])
    expect(result.buyHold?.reading.totalReturn).toBeCloseTo(0.2)
    expect(result.benchmark).toEqual({ kind: 'none' })
    expect(result.excess).toBeNull()
  })

  it('基准有值：起点之前是 null，超额收益 = 策略 − 基准', () => {
    const result = analyze(
      run,
      {
        equity: [1000, 1050, 1100, 1200],
        benchmark: { symbol: '000300.XSHG', mode: 'same-day', closes: [null, 4000, 4200, 4400] },
      },
      2,
    )
    if (result.benchmark.kind !== 'ok') throw new Error('应当有基准')
    expect(result.benchmark.curve[0]).toBeNull()
    expect(result.benchmark.reading.totalReturn).toBeCloseTo(0.1)
    expect(result.excess).toBeCloseTo(0.1)
  })

  it('基准取不到：把原因交出来，不编数', () => {
    const result = analyze(
      run,
      { equity: [1000, 1000, 1000, 1000], benchmark: { symbol: '000300.XSHG', error: 'no_bars', message: '没有日线' } },
      2,
    )
    expect(result.benchmark).toEqual({ kind: 'error', symbol: '000300.XSHG', error: 'no_bars', message: '没有日线' })
    expect(result.excess).toBeNull()
  })

  it('没有行情价格（Pine）：没有买入持有', () => {
    expect(
      analyze({ ...run, prices: undefined, benchmarkSymbol: undefined }, { equity: [1000, 1010, 1020, 1030] }, 2)
        .buyHold,
    ).toBeNull()
  })

  it('周线 52 根、总收益 10%：日频年化/夏普/索提诺一致不可用，总收益与曲线保留', () => {
    const weeklyTimes = Array.from({ length: 52 }, (_, index) => Date.UTC(2025, 0, 6) + index * 7 * DAY)
    const weeklyEquity = Array.from({ length: 52 }, (_, index) => 100_000 + (10_000 * index) / 51)
    const result = analyze(
      {
        ...run,
        cadence: 'coarse',
        initialCapital: 100_000,
        times: weeklyTimes,
        prices: { firstOpen: 100, closes: weeklyEquity.map((value) => value / 1000) },
        benchmarkSymbol: '000300.XSHG',
      },
      {
        equity: weeklyEquity,
        benchmark: {
          symbol: '000300.XSHG',
          mode: 'same-day',
          closes: weeklyEquity.map((value) => value / 10),
        },
      },
      2,
    )
    expect(result.strategy).toMatchObject({ annualReturn: null, sharpe: null, sortino: null })
    expect(result.strategy.totalReturn).toBeCloseTo(0.1)
    expect(result.buyHold?.reading).toMatchObject({ annualReturn: null, sharpe: null, sortino: null })
    expect(result.buyHold?.reading.totalReturn).toBeCloseTo(0.1)
    expect(result.buyHold?.curve).toHaveLength(52)
    if (result.benchmark.kind !== 'ok') throw new Error('应当有基准')
    expect(result.benchmark.reading).toMatchObject({ annualReturn: null, sharpe: null, sortino: null })
    expect(result.benchmark.reading.totalReturn).toBeCloseTo(0.1)
    expect(result.benchmark.curve).toHaveLength(52)
    expect(result.excess).toBeCloseTo(0)
  })

  it('数据不到 2 天：年化、夏普、索提诺不写，区间收益照写；满 2 天就有', () => {
    const of = (hours: number) => {
      const times = Array.from({ length: hours + 1 }, (_, index) => Date.UTC(2025, 0, 1) + index * 3_600_000)
      const equity = times.map((_, index) => 1000 * (1 + 0.02 * Math.sin(index)))
      return analyze({ ...run, cadence: 'intraday', initialCapital: 1000, times }, { equity }, 2)
    }
    expect(of(47)).toMatchObject({ short: true, strategy: { annualReturn: null, sharpe: null, sortino: null } })
    expect(of(47).strategy.totalReturn).not.toBeNull()
    expect(of(48)).toMatchObject({ short: false, dailyMetrics: true })
    expect(of(48).strategy.sharpe).not.toBeNull()
  })

  it('同样的 10% 改成日频观察：日频年化/夏普/索提诺可用，与周线口径不同', () => {
    const dailyTimes = Array.from({ length: 253 }, (_, index) => Date.UTC(2025, 0, 1) + index * DAY)
    const dailyEquity = Array.from(
      { length: 253 },
      (_, index) => 100_000 * (1 + 0.1 * (index / 252)) * (1 + 0.01 * Math.sin(index)),
    )
    dailyEquity[252] = 110_000
    const result = analyze(
      { ...run, cadence: 'daily', initialCapital: 100_000, times: dailyTimes },
      { equity: dailyEquity },
      2,
    )
    expect(result.dailyMetrics).toBe(true)
    expect(result.strategy.annualReturn).not.toBeNull()
    expect(result.strategy.sharpe).not.toBeNull()
    expect(result.strategy.sortino).not.toBeNull()
    expect(result.strategy.totalReturn).toBeCloseTo(0.1)
  })

  it('样本：交易笔数与有持仓的天数随结果交出，笔数少就是 low（夏普、索提诺旁要提醒）', () => {
    const result = analyze(
      run,
      {
        equity: [1000, 1050, 1100, 1200],
        trades: [
          { entryBar: 0, exitBar: 1 },
          { entryBar: 2, exitBar: null },
        ],
      },
      2,
    )
    expect(result.sample).toEqual({ trades: 2, heldDays: 4, low: true })
    expect(analyze(run, { equity: [1000, 1000, 1000, 1000] }, 2).sample).toEqual({ trades: 0, heldDays: 0, low: true })
  })
})
