// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'
import { periodKey } from './profile'
import { periodProfiles, rowGroup, visibleProfile } from './volume-profile'

const DAY = 86_400_000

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
    volume: 0,
    priceVolumes: rows,
  }
}

const inputs = (id: string, given: StudyInputs) => resolveInputs(studyDef(id)!, given)

describe('可见范围成交量分布（照 TradingView 的 Visible Range Volume Profile）', () => {
  const bars = [
    bar(0, [
      [100, 5, 0],
      [101, 1, 1],
    ]),
    bar(60_000, [
      [101, 30, 10],
      [102, 2, 3],
    ]),
    bar(120_000, [[103, 4, 4]]),
  ]
  const run = (given: StudyInputs = {}, visible = { from: 0, to: 2 }) =>
    visibleProfile(bars, inputs('volume-profile-visible', { layout: 'ticks', rows: 1, ...given }), { tick: 1, visible })
      .marks!.profiles!

  it('看得见的柱合成一个分布，框是整张图、画在右边；默认每行买卖两段，POC 红线 2px', () => {
    const [profile] = run()
    expect([profile.from, profile.to, profile.placement, profile.width]).toEqual([null, null, 'right', 0.3])
    expect(profile.rows).toEqual([
      { price: 100, values: [5, 0] },
      { price: 101, values: [31, 11] },
      { price: 102, values: [2, 3] },
      { price: 103, values: [4, 4] },
    ])
    expect(profile.poc).toEqual({ price: 101, color: '#ff0000', width: 2, extend: false })
  })

  it('价值区 70%：总量 60、要 42；POC 101 正好 42，照 ATAS 还要再加一行：上下都是 5，一样大加上面（102）', () => {
    const [profile] = run()
    expect([profile.valueArea!.low, profile.valueArea!.high]).toEqual([101, 102])
    expect(profile.valueArea!.color).toBeNull()
    expect(run({ valueAreaLines: true, extendValueArea: true })[0].valueArea).toMatchObject({
      color: 'rgba(21,146,230,1)',
      extendHigh: true,
      extendLow: true,
    })
  })

  it('只算看得见的柱；可见范围不给时不出图', () => {
    expect(run({}, { from: 2, to: 2 })[0].rows).toEqual([{ price: 103, values: [4, 4] }])
    expect(visibleProfile(bars, inputs('volume-profile-visible', {}), { tick: 1, visible: null }).marks).toBeUndefined()
  })

  it('量可以是总量、Delta（正的第一段、负的第二段）、笔数', () => {
    expect(run({ volume: 'total' })[0].rows[1].values).toEqual([42])
    expect(run({ volume: 'delta' })[0].rows.map((row) => row.values)).toEqual([
      [5, 0],
      [20, 0],
      [0, 1],
      [0, 0],
    ])
    expect(run({ volume: 'trades' })[0].rows[1].values).toEqual([2])
  })

  it('按行数分：这一段 100–103 共 4 档，分 2 行就是每行 2 个最小价位', () => {
    expect(rowGroup(bars, 0, 2, 1, 'rows', 2)).toBe(2)
    expect(rowGroup(bars, 0, 2, 1, 'rows', 24)).toBe(1)
    expect(rowGroup(bars, 0, 2, 1, 'ticks', 5)).toBe(5)
    expect(run({ layout: 'rows', rows: 2 })[0].rows.map((row) => row.price)).toEqual([100, 102])
  })
})

describe('按时段成交量分布（照 ATAS Volume profile 的 Profile 模式）', () => {
  const bars = [bar(DAY - 60_000, [[100, 1, 0]]), bar(DAY, [[101, 2, 0]]), bar(DAY + 60_000, [[102, 3, 0]])]
  const run = (given: StudyInputs = {}) =>
    periodProfiles(bars, inputs('volume-profile-tpo', { layout: 'ticks', rows: 1, ...given }), {
      tick: 1,
      visible: null,
    }).marks!.profiles!

  it('默认每个 UTC 日一个分布，框是这一天的柱，从开始那边画', () => {
    expect(run().map((profile) => [profile.from, profile.to, profile.placement, profile.rows.length])).toEqual([
      [0, 0, 'left', 1],
      [1, 2, 'left', 2],
    ])
  })

  it('只画最近几个时段；日从别的整点开始；按小时分', () => {
    expect(run({ count: 1 }).map((profile) => profile.from)).toEqual([1])
    expect(run({ sessionStart: 23 }).map((profile) => [profile.from, profile.to])).toEqual([[0, 2]])
    expect(run({ period: 'm1' }).length).toBe(3)
  })

  it('时段编号：周从周一起、月从 1 号起（UTC）', () => {
    const friday = Date.UTC(2026, 9, 9, 12)
    expect(periodKey(friday, 'week', 0)).toBe(periodKey(Date.UTC(2026, 9, 5), 'week', 0))
    expect(periodKey(Date.UTC(2026, 9, 4, 23), 'week', 0)).toBe(periodKey(friday, 'week', 0) - 1)
    expect(periodKey(friday, 'month', 0)).toBe(periodKey(Date.UTC(2026, 9, 1), 'month', 0))
    expect(periodKey(Date.UTC(2026, 9, 9, 0, 30), 'day', 1)).toBe(periodKey(Date.UTC(2026, 9, 8, 12), 'day', 1))
    expect(periodKey(Date.UTC(2026, 9, 9, 4, 59), 'h4', 0)).toBe(periodKey(Date.UTC(2026, 9, 9, 4), 'h4', 0))
  })
})
