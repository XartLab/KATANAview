// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bpText, commissionReach, costBins, placeOf, slippageScale, toPercent, valueAt } from './cost-model'

const tradesAt = (edges: number[], cost = 0) => edges.map((edge) => ({ edge, cost }))

describe('分布与滑块', () => {
  it('每个数落在一格里，近 0 处密；画到滑块能到的地方', () => {
    const bins = costBins(tradesAt([-3, -1, 0, 0.5, 3, 40_000]), 30)
    expect(bins.reduce((sum, bin) => sum + bin.count, 0)).toBe(6)
    expect(bins.find((bin) => bin.from === 0)).toMatchObject({ to: 1, count: 2 })
    expect(bins.at(-1)).toMatchObject({ to: 10_000, count: 1 })
    expect(costBins([], 30).at(-1)!.to).toBe(50)
    expect(costBins([], 0)[0]!.from).toBe(-5)
  })

  it('够不够付成本按每一笔自己的成本数，同一格里可以一半一半', () => {
    const bins = costBins([{ edge: 3, cost: 1 }, { edge: 3, cost: 4 }, ...tradesAt([-1])], 30)
    expect(bins.filter((bin) => bin.count > 0)).toMatchObject([
      { count: 1, lost: 1 },
      { count: 2, lost: 1 },
    ])
  })

  it('画的位置和拖回来的数互为反函数', () => {
    const bins = costBins(tradesAt([-40, 60]), 20)
    for (const value of [-20, 0, 0.7, 3.3, 14]) expect(valueAt(bins, placeOf(bins, value))).toBeCloseTo(value, 9)
    expect(valueAt(bins, -1)).toBe(-50)
  })

  it('滑块范围', () => {
    expect(commissionReach(0, 1.8)).toBe(10)
    expect(commissionReach(5, 12)).toBe(30)
    expect(commissionReach(5, 800)).toBe(50)
    expect(commissionReach(75, null)).toBe(80)
    expect(slippageScale(0, 0.1, 100_000)).toEqual({ step: 10, max: 1000 })
    expect(slippageScale(0, 0.01, 10)).toEqual({ step: 1, max: 100 })
    expect(toPercent(5)).toBe(0.05)
    expect([0, 0.158, 5, -30.52].map(bpText)).toEqual(['0.0bp', '0.16bp', '5.0bp', '-30.5bp'])
  })
})
