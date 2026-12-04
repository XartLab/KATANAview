// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cnMarketStats, snapshotStocks, type StockDay } from './cn-market-stats'

const stock = (change: number | null, extra: Partial<StockDay> = {}): StockDay => ({
  change,
  turnover: null,
  volumeRatio: null,
  traded: true,
  ...extra,
})

describe('大盘指标的口径（cnMarketStats）', () => {
  it('强势 / 弱势是涨跌幅 ≥ +3% / ≤ −3%（边界算进去）', () => {
    const stats = cnMarketStats([2.99, 3, 4, -3, -2.99, -5].map((change) => stock(change)))!
    expect(stats.strongUp).toBe(2)
    expect(stats.strongDown).toBe(2)
  })

  it('涨 >5% / 跌 >5% 是严格大于（正好 5% 不算）', () => {
    const stats = cnMarketStats([5, 5.01, 9.9, -5, -5.01].map((change) => stock(change)))!
    expect(stats.up5).toBe(2)
    expect(stats.down5).toBe(1)
  })

  it('平均涨跌是算术平均；中位涨跌取排序后第 n // 2 个（偶数个取靠上那个，不取两数平均）', () => {
    const stats = cnMarketStats([-2, 1, 3, 10].map((change) => stock(change)))!
    expect(stats.avgChange).toBe(3)
    expect(stats.medianChange).toBe(3)
    expect(cnMarketStats([-4, 0, 7].map((change) => stock(change)))!.medianChange).toBe(0)
  })

  it('涨平跌：没有涨跌幅的有成交票算平盘，三项加起来是有成交的只数', () => {
    const stats = cnMarketStats([stock(1), stock(0), stock(null), stock(-1), stock(-2)])!
    expect([stats.rising, stats.unchanged, stats.falling]).toEqual([1, 2, 2])
    expect(stats.total).toBe(5)
  })

  it('高换手是换手率 ≥ 5%；平均换手只平均有数的票；一只都没有换手率时两项是 null，不是 0', () => {
    const stats = cnMarketStats([
      stock(1, { turnover: 5 }),
      stock(1, { turnover: 4.99 }),
      stock(1, { turnover: 12 }),
      stock(1),
    ])!
    expect(stats.highTurnover).toBe(2)
    expect(stats.avgTurnover).toBeCloseTo(7.33, 2)
    const none = cnMarketStats([stock(1), stock(-1)])!
    expect(none.highTurnover).toBeNull()
    expect(none.avgTurnover).toBeNull()
  })

  it('放量占比 = 量比 ≥ 1.5 的只数 ÷ 有成交的只数（分母含没有量比的票）；平均与中位量比只算有数的', () => {
    const stats = cnMarketStats([
      stock(1, { volumeRatio: 1.5 }),
      stock(1, { volumeRatio: 0.5 }),
      stock(1, { volumeRatio: 2.2 }),
      stock(1),
    ])!
    expect(stats.highVolumeShare).toBe(50)
    expect(stats.avgVolumeRatio).toBeCloseTo(1.4, 6)
    expect(stats.medianVolumeRatio).toBe(1.5)
  })

  it('停牌（没有成交）哪一项都不算；全市场都没成交时没有读数（null）', () => {
    const stats = cnMarketStats([stock(5, { traded: false, turnover: 9, volumeRatio: 3 }), stock(-1)])!
    expect(stats.total).toBe(1)
    expect(stats.strongUp).toBe(0)
    expect(stats.highTurnover).toBeNull()
    expect(cnMarketStats([stock(0, { traded: false })])).toBeNull()
  })

  it('快照的行：没有成交量、涨跌幅也是 0 的是停牌；有涨跌幅没成交量的照算（TSP 同）', () => {
    const stocks = snapshotStocks([
      { changePercent: 0, volume: 0, turnoverRate: 0, volumeRatio: null },
      { changePercent: 1.2, volume: 0, turnoverRate: 3, volumeRatio: 1.1 },
      { changePercent: -0.5, volume: 100, turnoverRate: null, volumeRatio: 2 },
    ])
    expect(stocks.map((item) => item.traded)).toEqual([false, true, true])
    expect(stocks[1]).toEqual({ change: 1.2, turnover: 3, volumeRatio: 1.1, traded: true })
  })
})
