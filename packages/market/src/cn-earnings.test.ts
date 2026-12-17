// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bandOf, CAP_EDGES, earningsRow, moneyScore, PREV_EDGES, techScore } from './cn-earnings'
import type { DatasetRow } from './wire/dataset'

describe('分档', () => {
  it('小于第一个界是第 0 档，不小于最后一个界是最后一档，落在界上算上一档的上界', () => {
    expect([-9, -5, -4.9, 0, 2.99, 3, 9.4, 9.5, 20].map((value) => bandOf(value, PREV_EDGES))).toEqual([
      0, 1, 1, 2, 2, 3, 4, 5, 5,
    ])
    expect(bandOf(49, CAP_EDGES)).toBe(0)
    expect(bandOf(5000, CAP_EDGES)).toBe(5)
  })
})

describe('强弱分析的 1–10 分', () => {
  it('技术面：上涨家数占比线性映射，0% 是 1 分、100% 是 10 分、一半是 5.5 分', () => {
    expect([0, 0.5, 1].map(techScore)).toEqual([1, 5.5, 10])
  })
  it('资金面：指数涨跌幅 −3% 是 1 分、+3% 是 10 分、0 是 5.5 分，超出取端点', () => {
    expect([-3, 0, 3, -8, 8].map(moneyScore)).toEqual([1, 5.5, 10, 1, 10])
  })
})

const pool = (changes: number[]): DatasetRow[] =>
  changes.map((changePercent, index) => ({ symbol: `s${index}`, changePercent }))

describe('赚钱效应一天的行', () => {
  const snapshot: DatasetRow[] = [
    { marketCap: 30e8, changePercent: 2, volume: 100 },
    { marketCap: 40e8, changePercent: 4, volume: 100 },
    { marketCap: 200e8, changePercent: -1, volume: 100 },
    { marketCap: 6000e8, changePercent: 1, volume: 100 },
    // 停牌（没有成交量、涨跌幅 0）不算。
    { marketCap: 30e8, changePercent: 0, volume: 0 },
  ]
  const row = earningsRow({
    limitUp: pool([10, 10, 10, 10]),
    broken: pool([5]),
    limitDown: pool([-10]),
    prevLimitUp: pool([-6, 1, 1, 8, 10]),
    prevDayLimitUp: 5,
    snapshot,
    breadth: { rising: 3000, unchanged: 200, falling: 1800 },
    indexChange: 1.5,
  })
  it('涨停对比：只数、增幅（比上一个存档日）、封板成功率', () => {
    expect(row).toMatchObject({ limitUp: 4, limitDown: 1, broken: 1, limitUpGrowth: -20, sealRate: 80 })
  })
  it('昨日涨停：只数、平均涨跌幅、六档分段只数', () => {
    expect(row).toMatchObject({ prevLimitUpCount: 5, prevLimitUpChange: 2.8 })
    expect([1, 2, 3, 4, 5, 6].map((band) => row[`prevBand${band}`])).toEqual([1, 0, 2, 0, 1, 1])
  })
  it('市值分档：各档平均涨跌幅，没有票的档是 null', () => {
    expect([1, 2, 3, 4, 5, 6].map((band) => row[`capBand${band}`])).toEqual([3, null, -1, null, null, 1])
  })
  it('强弱：技术面 = 上涨占比 60%，资金面 = 上证 +1.5%，两个分的平均', () => {
    expect(row).toMatchObject({ upShare: 60, indexChange: 1.5, techScore: 6.4, moneyScore: 7.8 })
    expect(row.strengthScore).toBe(7.1)
  })
  it('缺的块是 null，不写 0：没有快照、涨跌分布、指数、增幅基准', () => {
    const blank = earningsRow({
      limitUp: [],
      broken: [],
      limitDown: [],
      prevLimitUp: [],
      prevDayLimitUp: null,
      snapshot: null,
      breadth: null,
      indexChange: null,
    })
    expect(blank).toMatchObject({
      limitUp: 0,
      limitUpGrowth: null,
      sealRate: null,
      prevLimitUpChange: null,
      prevBand1: null,
      capBand1: null,
      upShare: null,
      techScore: null,
      moneyScore: null,
      strengthScore: null,
    })
  })
})
