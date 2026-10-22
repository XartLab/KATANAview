// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { footprintRows } from '../model/footprint'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { pocIndex, profileRows, valueArea } from './profile'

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
