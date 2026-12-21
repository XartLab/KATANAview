// SPDX-License-Identifier: AGPL-3.0-only
// 大盘指标与趋势强度的金样例（#2654）：cn-market-stats.vectors.json 由 packages/market/scripts/cn_market_stats_reference.py
// （照 TSP 那几行公式、用标准库另写的 Python）跑出；样例里 expect 是我们的输出，tsp 是 TSP 口径原样的，两者不同处的 why 写为什么。
// 重跑：在仓库根目录 `python3 packages/market/scripts/cn_market_stats_reference.py`，再 `pnpm exec vp check --fix` 那个 JSON，再跑这个测试。
// TS 的读数取到 4 位小数，Python 不取：比的时候放 5e-5 的容差（四舍五入到 4 位的最大误差），其余逐项相等。
import { describe, expect, it } from 'vite-plus/test'
import {
  cnMarketStats,
  cnTrendReadings,
  dailyVolumeRatio,
  dayChangePercent,
  snapshotStocks,
  type StockDay,
  type TrendStock,
} from './cn-market-stats'
import vectors from './cn-market-stats.vectors.json'

type Expected = Record<string, number | null> | null

function close(actual: Readonly<Record<string, number | null>> | null, expected: Expected) {
  if (expected === null) {
    expect(actual).toBeNull()
    return
  }
  expect(actual).not.toBeNull()
  expect(Object.keys(actual!).sort()).toEqual(Object.keys(expected).sort())
  for (const [key, want] of Object.entries(expected)) {
    const got = actual![key]
    if (want === null || got === null) expect([key, got]).toEqual([key, want])
    else expect(Math.abs(got - want), `${key}: ${got} vs ${want}`).toBeLessThanOrEqual(5e-5)
  }
}

type VectorStock = { name: string; closes: (number | null)[]; volumes: (number | null)[] }
const nan = (value: number | null) => (value === null ? Number.NaN : value)

/** 从早到晚的日线 → 趋势强度要的一只票（从当天往回）。 */
function trendStock(stock: VectorStock): TrendStock {
  const today = stock.closes.at(-1) ?? null
  const volume = stock.volumes.at(-1) ?? null
  return {
    traded: today !== null && volume !== null && volume > 0,
    closes: stock.closes.map(nan).reverse(),
  }
}

/** 同一份日线 → 大盘指标要的一只票（换手是 null：日线没有流通股本）。 */
function dayStock(stock: VectorStock): StockDay {
  const [prev, today] = stock.closes.slice(-2)
  const traded = trendStock(stock).traded
  return {
    traded,
    change: traded && prev !== null && today !== null ? dayChangePercent(today, prev) : null,
    turnover: null,
    volumeRatio: dailyVolumeRatio(stock.volumes.map(nan).reverse()),
  }
}

describe('大盘指标的金样例（快照的行）', () => {
  it.each(vectors.snapshot)('$name', (sample) => {
    close(cnMarketStats(snapshotStocks(sample.rows)), sample.expect as Expected)
  })
})

describe('趋势强度的金样例（日线）', () => {
  it.each(vectors.trend)('$name：站上均线、60 日新高新低与高低比', (sample) => {
    const stocks = sample.stocks as VectorStock[]
    close({ ...cnTrendReadings(stocks.map(trendStock)) }, sample.expect as Expected)
  })

  it.each(vectors.trend)('$name：日线量比（当日量 ÷ 前 5 日均量）', (sample) => {
    const stocks = sample.stocks as VectorStock[]
    for (const [name, want] of Object.entries(sample.volumeRatios as unknown as Record<string, number | null>)) {
      const stock = stocks.find((item) => item.name === name)!
      const got = dailyVolumeRatio(stock.volumes.map(nan).reverse())
      if (want === null) expect([name, got]).toEqual([name, null])
      else expect(Math.abs(got! - want), name).toBeLessThanOrEqual(5e-5)
    }
  })

  it.each(vectors.trend)('$name：同一天由日线算的大盘指标', (sample) => {
    const stocks = sample.stocks as VectorStock[]
    close(cnMarketStats(stocks.map(dayStock)), sample.statsExpect as Expected)
  })
})

describe('口径的几条要点（单独写出来好读）', () => {
  const stock = (change: number | null, extra: Partial<StockDay> = {}): StockDay => ({
    change,
    turnover: null,
    volumeRatio: null,
    traded: true,
    ...extra,
  })

  it('强弱势取等（±3% 算），涨 >5% / 跌 >5% 不取等（正好 5% 不算）', () => {
    const stats = cnMarketStats([3, 2.99, 5, 5.01, -3, -5, -5.01].map((change) => stock(change)))!
    expect([stats.strongUp, stats.strongDown]).toEqual([3, 3])
    expect([stats.up5, stats.down5]).toEqual([1, 1])
  })

  it('中位涨跌取排序后第 n // 2 只（偶数只取靠上那只，不取两数平均）', () => {
    expect(cnMarketStats([-2, 1, 3, 10].map((change) => stock(change)))!.medianChange).toBe(3)
  })

  it('放量占比的分母是有成交的只数，没有量比的票也算进分母', () => {
    const stats = cnMarketStats([stock(1, { volumeRatio: 1.5 }), stock(1, { volumeRatio: 0.5 }), stock(1)])!
    expect(stats.highVolumeShare).toBeCloseTo(33.3333, 4)
  })

  it('站上均线：窗口不满的票算进分母、不算进分子；一只都判不了的列是 null', () => {
    const closes = (n: number, value: number) => Array.from({ length: n }, () => value)
    const readings = cnTrendReadings([
      { traded: true, closes: closes(60, 10) },
      { traded: true, closes: closes(5, 10) },
    ])
    expect(readings.aboveMa5).toBe(100)
    expect(readings.aboveMa20).toBe(50)
    expect(cnTrendReadings([{ traded: true, closes: closes(4, 10) }]).aboveMa5).toBeNull()
  })

  it('窗口里缺一天（NaN）就到此为止：后面的天不拿来补', () => {
    const closes = [10, 9, 9, 9, Number.NaN, ...Array.from({ length: 60 }, () => 1)]
    expect(cnTrendReadings([{ traded: true, closes }]).aboveMa20).toBeNull()
  })

  it('由收盘与昨收算涨跌幅先取两位小数：昨收 10、收 10.5 / 9.5 正好 ±5%，不算涨跌 >5%（#2956 评审）', () => {
    expect(dayChangePercent(10.5, 10)).toBe(5)
    expect(dayChangePercent(9.5, 10)).toBe(-5)
    expect(dayChangePercent(10.3, 10)).toBe(3)
    expect(dayChangePercent(10, 0)).toBeNull()
    const day = (close: number) => ({
      traded: true,
      change: dayChangePercent(close, 10),
      turnover: null,
      volumeRatio: null,
    })
    const stats = cnMarketStats([day(10.5), day(9.5), day(10.3), day(9.7)])!
    expect([stats.up5, stats.down5]).toEqual([0, 0])
    expect([stats.strongUp, stats.strongDown]).toEqual([2, 2])
  })

  it('收盘正好等于均线（非整数价，浮点累加有误差）算站上；正好等于窗口最高 / 最低算新高 / 新低（#2956 评审）', () => {
    for (const price of [10.1, 20.3, 0.07, 1234.56]) {
      const readings = cnTrendReadings([{ traded: true, closes: Array.from({ length: 60 }, () => price) }])
      expect([readings.aboveMa5, readings.aboveMa20, readings.aboveMa60], String(price)).toEqual([100, 100, 100])
      expect([readings.newHigh60, readings.newLow60], String(price)).toEqual([1, 1])
    }
    // 差一跳（0.01 元）的价不当成相等：收 10.09、前 59 天都是 10.1，没站上 MA60，也不是新高。
    const below = cnTrendReadings([{ traded: true, closes: [10.09, ...Array.from({ length: 59 }, () => 10.1)] }])
    expect([below.aboveMa60, below.newHigh60, below.newLow60]).toEqual([0, 0, 1])
  })

  it('日线量比：前 5 天缺一天、当天没量都是 null', () => {
    expect(dailyVolumeRatio([300, 100, 100, 100, 100, 100])).toBe(3)
    expect(dailyVolumeRatio([300, 100, Number.NaN, 100, 100, 100])).toBeNull()
    expect(dailyVolumeRatio([0, 100, 100, 100, 100, 100])).toBeNull()
    expect(dailyVolumeRatio([300, 100, 100])).toBeNull()
  })
})
