// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { correlation, histogram, logReturns, maxDrawdown, mean, simpleReturns, stdev, volatility } from './calc'
import vectors from './calc.vectors.json'

const close = (actual: readonly number[], expected: readonly number[]) => {
  expect(actual).toHaveLength(expected.length)
  actual.forEach((value, i) => expect(value).toBeCloseTo(expected[i], 12))
}

describe('分析组件的纯计算（金样例）', () => {
  it('收益', () => {
    close(simpleReturns(vectors.prices), vectors.simpleReturns)
    close(logReturns(vectors.prices), vectors.logReturns)
  })

  it('标准差与波动（样本标准差，给了期数就年化）', () => {
    expect(stdev(vectors.simpleReturns)).toBeCloseTo(vectors.stdevOfSimpleReturns, 12)
    expect(volatility(vectors.simpleReturns)).toBeCloseTo(vectors.stdevOfSimpleReturns, 12)
    expect(volatility(vectors.simpleReturns, 252)).toBeCloseTo(vectors.volatilityAnnualized252, 12)
  })

  it('最大回撤', () => {
    expect(maxDrawdown(vectors.prices)).toBeCloseTo(vectors.maxDrawdown, 12)
  })

  it('相关', () => {
    expect(correlation(vectors.correlation.a, vectors.correlation.b)).toBeCloseTo(vectors.correlation.value, 12)
  })

  it('等宽分组', () => {
    const bins = histogram(vectors.histogram.values, vectors.histogram.bins)
    expect(bins.map((bin) => bin.count)).toEqual(vectors.histogram.counts)
    expect([bins[0].from, ...bins.map((bin) => bin.to)]).toEqual(vectors.histogram.edges)
  })
})

describe('算不出来是 null，不是 0', () => {
  it('数据不够', () => {
    expect(mean([])).toBeNull()
    expect(stdev([1])).toBeNull()
    expect(volatility([0.1])).toBeNull()
    expect(maxDrawdown([])).toBeNull()
    expect(correlation([1], [2])).toBeNull()
    expect(histogram([], 10)).toEqual([])
  })

  it('一列没有波动时相关是 null', () => {
    expect(correlation([1, 1, 1], [1, 2, 3])).toBeNull()
  })

  it('没跌过的回撤是 0', () => {
    expect(maxDrawdown([1, 2, 3])).toBe(0)
  })

  it('非正数的价格那一段不算收益', () => {
    expect(simpleReturns([0, 1, 2])).toEqual([1])
    expect(logReturns([1, -1, 2, 4])).toEqual([Math.log(2)])
  })

  it('长短不一的两列按末尾对齐', () => {
    expect(correlation([9, 9, 1, 2, 3], [1, 2, 3])).toBeCloseTo(1, 12)
  })

  it('全都一样时只有一格', () => {
    expect(histogram([2, 2, 2], 5)).toEqual([{ from: 2, to: 2, count: 3 }])
  })
})
