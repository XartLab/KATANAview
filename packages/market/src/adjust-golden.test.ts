// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '@katanaview/chart/datafeed'
import { adjustRatio, convertBars, factorsAsOf, fundFactors, latestFactor, type AdjustFactor } from './adjust'
import vectors from './adjust.vectors.json'

// 复权金样例（#2693，TSP I06）：adjust.vectors.json 是用 TSP（shy3130/tick-stock-panel@51f0929，MIT）自己的
// backend/app/services/minute_adjust.py compute_ratio_pairs 跑出来的（前复权 = 不复权 × cum ÷ total，后复权 = 前复权 × total），
// 生成脚本不进仓库（照 emotion-score.vectors.json 的做法）：在 TSP 的 backend 下 stub 掉 tivelo_data，把每例的事件比例写成
// adj_factor / adj_factor_etf 的 parquet 让它读。覆盖多次除权、因子缺日（生效日没有柱）、上市首日、PIT、ETF 拆分与派现（510500 的真事件：
// 东方财富 fundf10 分红送配页与腾讯不复权日线，2026-12-05 读）。

const day = (date: string) => Date.parse(`${date}T00:00:00Z`)
type Case = (typeof vectors)[number]

const barsOf = (item: Case): Bar[] =>
  item.bars.map(({ date, ohlc: [open, high, low, close] }) => ({
    time: day(date),
    open,
    high,
    low,
    close,
    volume: 100,
  }))
const factorsOf = (item: Case): AdjustFactor[] => item.factors.map(({ date, factor }) => ({ time: day(date), factor }))
const asOfOf = (item: Case) => (item.asOf ? day(item.asOf) : Infinity)
const ohlc = (bars: readonly Bar[]) => bars.map((bar) => [bar.open, bar.high, bar.low, bar.close])

function expectClose(got: number[][], want: number[][]) {
  expect(got).toHaveLength(want.length)
  got.forEach((row, i) => row.forEach((value, j) => expect(value).toBeCloseTo(want[i][j], 8)))
}

describe('复权与 TSP 口径逐根一致（金样例）', () => {
  it.each(vectors)('$name：前复权、后复权', (item) => {
    const bars = barsOf(item)
    const factors = factorsOf(item)
    expectClose(ohlc(convertBars(bars, factors, 'none', 'forward', asOfOf(item))), item.forward)
    expectClose(ohlc(convertBars(bars, factors, 'none', 'backward', asOfOf(item))), item.backward)
  })

  it.each(vectors)('$name：三种口径互转回得来', (item) => {
    const bars = barsOf(item)
    const factors = factorsOf(item)
    const asOf = asOfOf(item)
    const forward = convertBars(bars, factors, 'none', 'forward', asOf)
    expectClose(ohlc(convertBars(forward, factors, 'forward', 'backward', asOf)), item.backward)
    expectClose(ohlc(convertBars(forward, factors, 'forward', 'none', asOf)), ohlc(bars))
  })

  it('ETF：东方财富的派现与拆分折算记录 + 不复权日线合成的因子跟金样例一致（拆分从折算日的下一天起生效）', () => {
    const item = vectors.find((entry) => entry.fundEvents)!
    const got = fundFactors(item.fundEvents!, barsOf(item))
    expect(got.map((factor) => new Date(factor.time).toISOString().slice(0, 10))).toEqual(
      item.factors.map((factor) => factor.date),
    )
    got.forEach((factor, i) => expect(factor.factor).toBeCloseTo(item.factors[i].factor, 12))
    // 折算日那根（08-26）还是旧价，下一根（08-29）才是新价：前复权后两根接得上（差不到 2%，不是差一个 1.1454 倍）。
    const forward = convertBars(barsOf(item), got, 'none', 'forward')
    expect(forward[3].open / forward[2].close).toBeGreaterThan(0.98)
  })
})

describe('PIT 与边界', () => {
  const factors: AdjustFactor[] = [
    { time: day('1900-01-01'), factor: 1 },
    { time: day('2025-06-16'), factor: 4 / 3 },
    { time: day('2026-03-23'), factor: 8 / 3 },
  ]

  it('asOf 之前只认已生效的因子：前复权基准是那天的累计因子，之后的除权不回头改', () => {
    expect(factorsAsOf(factors, day('2025-12-31'))).toHaveLength(2)
    expect(adjustRatio(factors, day('2025-06-13'), 'forward', day('2025-12-31'))).toBeCloseTo(3 / 4, 12)
    expect(adjustRatio(factors, day('2025-06-13'), 'forward')).toBeCloseTo(3 / 8, 12)
    // asOf 之后的柱那时还不存在，不调。
    expect(adjustRatio(factors, day('2026-06-01'), 'forward', day('2025-12-31'))).toBe(1)
  })

  it('最近一次因子：跳过 1900 年那项 1，asOf 之后的不算', () => {
    expect(latestFactor(factors)?.time).toBe(day('2026-03-23'))
    expect(latestFactor(factors, day('2025-12-31'))?.time).toBe(day('2025-06-16'))
    expect(latestFactor([{ time: day('1900-01-01'), factor: 1 }])).toBeNull()
  })

  it('基金：上市之前的事件跳过；派现不小于前收报错（数据不对，不静默算出负价）', () => {
    const closes = [{ time: day('2025-01-02'), close: 1 }]
    expect(fundFactors([{ exDate: '2024-06-01', cash: 0.1 }], closes)).toEqual([])
    expect(() => fundFactors([{ exDate: '2025-02-03', cash: 1 }], closes)).toThrow()
  })
})
