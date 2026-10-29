// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { footprintRows } from '../model/footprint'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { developingLevels, pocIndex, profileRows, valueArea } from './profile'

/** 一根柱：levels 是 [价位, 主动买, 主动卖]，笔数记 1。 */
function bar(time: number, levels: readonly (readonly [number, number, number])[]): Bar {
  const rows = new Float64Array(levels.length * PRICE_VOLUME.stride)
  levels.forEach(([price, buy, sell], index) =>
    rows.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = levels.map(([price]) => price)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume: levels.reduce((sum, [, b, s]) => sum + b + s, 0),
    priceVolumes: rows,
  }
}

describe('成交量分布：并行', () => {
  const bars = [
    bar(0, [
      [100.1, 1, 2],
      [100.2, 3, 0],
      [100.4, 0, 5],
    ]),
    bar(60_000, [
      [100.2, 2, 2],
      [100.9, 1, 0],
    ]),
    { time: 120_000, open: 1, high: 1, low: 1, close: 1, volume: 9 },
  ]

  it('一段柱按价位加起来，几个最小价位并一行、从 0 价位对齐；没有价位明细的柱不算', () => {
    const rows = profileRows(bars, 0, 2, 0.1, 2)
    expect([...rows.price]).toEqual([100, 100.2, 100.4, 100.8])
    expect([...rows.buy]).toEqual([1, 5, 0, 1])
    expect([...rows.sell]).toEqual([2, 2, 5, 0])
    expect([...rows.trades]).toEqual([1, 2, 1, 1])
    expect([...rows.volume].reduce((a, b) => a + b, 0)).toBe(bars[0].volume + bars[1].volume)
  })

  it('一根柱的分布跟它的足迹一行一行对得上', () => {
    for (const group of [1, 2, 5]) {
      const profile = profileRows(bars, 1, 1, 0.1, group)
      const footprint = footprintRows(bars[1].priceVolumes!, 0.1, group)
      expect([[...profile.price], [...profile.volume], [...profile.buy], [...profile.sell]]).toEqual([
        [...footprint.price],
        [...footprint.volume],
        [...footprint.buy],
        [...footprint.sell],
      ])
    }
  })
})

describe('成交量分布：POC 与价值区（照 ATAS DynamicLevels.cs）', () => {
  // 量：5, 10, 20, 50, 15, 5, 30（共 135，70% 是 94.5）。POC 在 3。
  const volume = [5, 10, 20, 50, 15, 5, 30]

  it('POC 是量最大的那行，并列取价格低的；没成交时没有', () => {
    expect(pocIndex(volume)).toBe(3)
    expect(pocIndex([4, 9, 9, 1])).toBe(1)
    expect(pocIndex([0, 0])).toBe(-1)
  })

  it('每次比上下各一行：下 20 > 上 15、上 15 > 下 10、下 10 > 上 5，加到 95 够了', () => {
    expect(valueArea(volume, 0.7)).toEqual({ low: 1, high: 4 })
  })

  it('每次比上下各两行（ATAS 的 Value area step）：下 30 > 上 20，再上 20 > 下 5，加到 100 够了', () => {
    expect(valueArea(volume, 0.7, 2)).toEqual({ low: 1, high: 5 })
  })

  it('一样大加上面；一边到头了只加另一边；100% 时加到两头', () => {
    expect(valueArea([10, 50, 10], 0.75)).toEqual({ low: 1, high: 2 })
    expect(valueArea([50, 10, 20], 0.8)).toEqual({ low: 0, high: 2 })
    expect(valueArea(volume, 1)).toEqual({ low: 0, high: 6 })
    expect(valueArea([0, 0], 0.7)).toBeNull()
  })
})

describe('动态 POC 与价值区（照 TradingView 的 Developing POC、Developing VA）', () => {
  // 最小价位 1、每行 1 个：第一根 100 上 5；第二根 101 上 8、102 上 1；第三根 100 上 20。
  const bars = [
    bar(0, [[100, 3, 2]]),
    bar(60_000, [
      [101, 6, 2],
      [102, 1, 0],
    ]),
    bar(120_000, [[100, 10, 10]]),
  ]

  it('每根收完时那一截的 POC 与价值区：100 → 101（价值区 100–101）→ 100', () => {
    const levels = developingLevels(bars, 0, 2, 1, 1, 0.7)
    // 第二根：5、8、1，POC 101；要 9.8，上 1 小于下 5，加下面到 13 够了。第三根：25、8、1，POC 100 一行就超过 23.8。
    expect([...levels.poc]).toEqual([100, 101, 100])
    expect([...levels.high]).toEqual([100, 101, 100])
    expect([...levels.low]).toEqual([100, 100, 100])
  })

  it('最后一根就是整段分布的 POC 与价值区', () => {
    const levels = developingLevels(bars, 0, 1, 1, 1, 0.7)
    const rows = profileRows(bars, 0, 1, 1, 1)
    const area = valueArea(rows.volume, 0.7)!
    expect([levels.poc[1], levels.low[1], levels.high[1]]).toEqual([
      rows.price[pocIndex(rows.volume)],
      rows.price[area.low],
      rows.price[area.high],
    ])
  })

  it('还没有成交的柱是 NaN；几个最小价位并一行时按行的起价', () => {
    const empty = { time: 0, open: 1, high: 1, low: 1, close: 1, volume: 0 }
    const levels = developingLevels([empty, ...bars], 0, 2, 1, 2, 0.7)
    expect(Number.isNaN(levels.poc[0])).toBe(true)
    // 每行 2 个最小价位：100、101 并成 100 那行（5 → 13），102 在 102 那行。
    expect([levels.poc[1], levels.poc[2]]).toEqual([100, 100])
  })
})
