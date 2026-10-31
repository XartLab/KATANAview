// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PRICE_VOLUME, type Bar } from '../model/types'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'
import { periodKey } from './profile'
import { anchorIndex, autoAnchoredProfile, periodProfiles, rowGroup, visibleProfile } from './volume-profile'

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

describe('成交量分布与 TPO（照 ATAS Volume profile 的 Profile 模式）', () => {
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

describe('分布的动态 POC 与动态价值区（照 TradingView 的 Developing POC、Developing VA）', () => {
  // 两天：第一天一根，第二天两根。最小价位 1、每行 1 个，线画在行的中线（每行 1 个最小价位时就是起价）。
  const bars = [
    bar(DAY - 60_000, [[100, 1, 0]]),
    bar(DAY, [
      [101, 2, 0],
      [102, 1, 0],
    ]),
    bar(DAY + 60_000, [[102, 3, 0]]),
  ]
  const run = (given: StudyInputs) =>
    periodProfiles(bars, inputs('volume-profile-tpo', { layout: 'ticks', rows: 1, ...given }), {
      tick: 1,
      visible: null,
    })

  it('默认不画', () => {
    expect(run({}).plots).toEqual([])
  })

  it('每个时段各算各的：第二天 POC 从 101 走到 102；时段开头那一笔透明，前后两天不连', () => {
    const [poc] = run({ developingPoc: true }).plots
    expect([poc.key, poc.kind, poc.color]).toEqual(['developingPoc', 'step', '#ff0000'])
    expect(poc.values).toEqual([100, 101, 102])
    expect(poc.colors).toEqual(['rgba(0,0,0,0)', 'rgba(0,0,0,0)', '#ff0000'])
  })

  it('动态价值区两条线：第二天第一根 2、1，70% 要 2.1，POC 101 一行不够、加上 102；第二根 2、4，要 4.2，POC 102 一行的 4 还不到，再加下面的 101', () => {
    const plots = run({ developingVa: true }).plots
    expect(plots.map((plot) => [plot.key, plot.values])).toEqual([
      ['developingVah', [100, 102, 102]],
      ['developingVal', [100, 101, 101]],
    ])
  })

  it('几个最小价位并一行时线在行的中线：每行 2 个最小价位，101 在 [100, 102) 那行，中线 100.5', () => {
    const [poc] = run({ developingPoc: true, rows: 2 }).plots
    expect(poc.values[1]).toBe(100.5)
  })
})

describe('自动锚定成交量分布（照 TradingView 的 Auto Anchored Volume Profile）', () => {
  // 1 分钟一根，跨两个 UTC 日：第 2 根最高价最高、第 1 根最低价最低、第 3 根量最大。
  const bars = [
    bar(DAY - 120_000, [[101, 1, 0]]),
    bar(DAY - 60_000, [
      [99, 1, 0],
      [100, 1, 0],
    ]),
    bar(DAY, [[105, 1, 1]]),
    bar(DAY + 60_000, [[102, 9, 9]]),
    bar(DAY + 120_000, [[103, 1, 0]]),
  ].map((item) => ({
    ...item,
    volume: item.priceVolumes!.filter((_, at) => at % PRICE_VOLUME.stride === 1).reduce((a, b) => a + b, 0),
  }))

  it('最近 Length 根里最高价最高、最低价最低、量最大的那根；Length 不够时只在最近几根里找', () => {
    expect(anchorIndex(bars, 'highestHigh', 20)).toBe(2)
    expect(anchorIndex(bars, 'lowestLow', 20)).toBe(1)
    expect(anchorIndex(bars, 'highestVolume', 20)).toBe(3)
    expect(anchorIndex(bars, 'lowestLow', 2)).toBe(3)
  })

  it('时段：最近一个 UTC 日开始的那根；Auto 在日内图上按时段；月、年里都在同一段时从头算', () => {
    expect(anchorIndex(bars, 'session', 20)).toBe(2)
    expect(anchorIndex(bars, 'auto', 20)).toBe(2)
    expect(anchorIndex(bars, 'year', 20)).toBe(0)
    expect(anchorIndex([], 'session', 20)).toBe(-1)
  })

  it('Auto 在日线上按月：1 号开始的那根', () => {
    const days = [Date.UTC(2026, 8, 29), Date.UTC(2026, 8, 30), Date.UTC(2026, 9, 1), Date.UTC(2026, 9, 2)].map(
      (time) => bar(time, [[100, 1, 0]]),
    )
    expect(anchorIndex(days, 'auto', 20)).toBe(2)
  })

  it('从锚点到最后一根一个分布，框也是这一段，默认画在右边', () => {
    const output = autoAnchoredProfile(
      bars,
      inputs('volume-profile-auto-anchored', { anchor: 'highestHigh', layout: 'ticks', rows: 1 }),
      { tick: 1, visible: null },
    )
    const [profile] = output.marks!.profiles!
    expect([profile.from, profile.to, profile.placement]).toEqual([2, 4, 'right'])
    expect(profile.rows.map((row) => row.price)).toEqual([102, 103, 105])
    expect(profile.poc!.price).toBe(102)
  })
})
