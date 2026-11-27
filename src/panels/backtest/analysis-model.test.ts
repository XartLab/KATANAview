// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { analyze } from './analysis-model'

const DAY = 86_400_000
const T0 = Date.UTC(2026, 10, 2)
const times = [0, 1, 2, 3].map((index) => T0 + index * DAY)
const run = {
  times,
  initialCapital: 1000,
  prices: { firstOpen: 10, closes: [11, 12, 11, 12] },
  benchmarkSymbol: '000300.XSHG',
}

describe('策略、买入持有与沪深 300 的读数', () => {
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
