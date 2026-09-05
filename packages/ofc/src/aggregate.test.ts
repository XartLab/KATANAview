// aggregate.test.ts —— 足迹格 tick 聚合(Phase 1.1)纯函数单测。
//
// 验收锚点：
//  - grouping=1 恒等：返回原始 levels 引用 + 原始 poc（零拷贝,引擎行为逐字节等同现状）；
//  - grouping=N 合并相邻 N 档,总量守恒,POC 取总量最大桶；
//  - 结果升序（与原始 levels 约定一致）；
//  - 桶归属走整数 tick 索引判定,浮点 tick 不产生 0.1/0.2 类舍入漂移。

import { describe, expect, it } from 'vitest'
import { groupFootprintLevels } from './aggregate'
import type { FootprintBar, FootprintLevel } from './types'

function makeBar(rows: [price: number, bid: number, ask: number][]): FootprintBar {
  const levels: FootprintLevel[] = rows.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const bidVolume = levels.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = levels.reduce((s, l) => s + l.askVolume, 0)
  return {
    time: 1_700_000_000,
    open: levels[0]?.price ?? 0,
    high: levels[levels.length - 1]?.price ?? 0,
    low: levels[0]?.price ?? 0,
    close: levels[levels.length - 1]?.price ?? 0,
    levels,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: levels[2]?.price ?? 0,
    pocVolume: 0,
  }
}

describe('groupFootprintLevels', () => {
  it('grouping<=1 恒等：返回原始 levels 引用与原始 poc（零拷贝）', () => {
    const bar = makeBar([
      [10, 10, 12],
      [11, 11, 13],
      [12, 12, 14],
    ])
    const view = groupFootprintLevels(bar, 1, 1)
    expect(view.levels).toBe(bar.levels) // 同一数组引用
    expect(view.pocPrice).toBe(bar.pocPrice)
    expect(view.pocVolume).toBe(bar.pocVolume)
    // grouping 传 0 / 负数 / 非数一律视为 1
    expect(groupFootprintLevels(bar, 1, 0).levels).toBe(bar.levels)
    expect(groupFootprintLevels(bar, 1, -3).levels).toBe(bar.levels)
  })

  it('grouping=2 合并相邻档、bid/ask 求和、总量守恒', () => {
    const bar = makeBar([
      [10, 10, 12],
      [11, 11, 13],
      [12, 12, 14],
      [13, 13, 15],
      [14, 14, 16],
    ])
    const view = groupFootprintLevels(bar, 1, 2)
    // 桶:10=[10,11] 12=[12,13] 14=[14]
    expect(view.levels).toEqual([
      { price: 10, bidVolume: 21, askVolume: 25 },
      { price: 12, bidVolume: 25, askVolume: 29 },
      { price: 14, bidVolume: 14, askVolume: 16 },
    ])
    // 总量守恒：合并不吞量
    expect(view.levels.reduce((s, l) => s + l.bidVolume, 0)).toBe(bar.bidVolume)
    expect(view.levels.reduce((s, l) => s + l.askVolume, 0)).toBe(bar.askVolume)
  })

  it('POC 取总量最大的桶（bid+ask 之和）,不是按原始 poc 迁移', () => {
    const bar = makeBar([
      [10, 100, 100], // total 200
      [11, 1, 1], // total 2
      [12, 50, 60], // total 110
    ])
    const view = groupFootprintLevels(bar, 1, 2)
    // 桶:10=[10,11] total 202, 12=[12] total 110 → POC 10
    expect(view.pocPrice).toBe(10)
    expect(view.pocVolume).toBe(202)
  })

  it('输出升序（与原始 levels 约定一致）', () => {
    const bar = makeBar([
      [10, 1, 1],
      [11, 1, 1],
      [12, 1, 1],
      [13, 1, 1],
      [14, 1, 1],
    ])
    const view = groupFootprintLevels(bar, 1, 2)
    expect(view.levels.map((l) => l.price)).toEqual([10, 12, 14])
    for (let i = 1; i < view.levels.length; i++) {
      expect(view.levels[i].price).toBeGreaterThan(view.levels[i - 1].price)
    }
  })

  it('空 levels 返回空数组,poc 为 0', () => {
    const bar = makeBar([])
    const view = groupFootprintLevels(bar, 1, 4)
    expect(view.levels).toEqual([])
    expect(view.pocPrice).toBe(0)
    expect(view.pocVolume).toBe(0)
  })

  it('小数 grouping 四舍五入到整数（2.4 → 2）', () => {
    const bar = makeBar([
      [10, 1, 1],
      [11, 1, 1],
      [12, 1, 1],
    ])
    const view = groupFootprintLevels(bar, 1, 2.4)
    expect(view.levels).toEqual([
      { price: 10, bidVolume: 2, askVolume: 2 },
      { price: 12, bidVolume: 1, askVolume: 1 },
    ])
  })

  it('浮点 tick 桶归属稳健：100.00~100.04 / tick=0.01 / grouping=2 → 桶心在 0.02 倍格', () => {
    const bar = makeBar([
      [100.0, 10, 12],
      [100.01, 11, 13],
      [100.02, 12, 14],
      [100.03, 13, 15],
      [100.04, 14, 16],
    ])
    const view = groupFootprintLevels(bar, 0.01, 2)
    // 整数索引分桶:100.00(10000)+100.01(10001)→10000;100.02(10002)+100.03(10003)→10002;100.04→10004
    expect(view.levels).toHaveLength(3)
    expect(view.levels[0].price).toBeCloseTo(100.0, 6)
    expect(view.levels[0].bidVolume).toBe(21)
    expect(view.levels[0].askVolume).toBe(25)
    expect(view.levels[1].price).toBeCloseTo(100.02, 6)
    expect(view.levels[1].bidVolume).toBe(25)
    expect(view.levels[1].askVolume).toBe(29)
    expect(view.levels[2].price).toBeCloseTo(100.04, 6)
    // POC = 总量最大桶 100.02（54 > 46 > 30）
    expect(view.pocPrice).toBeCloseTo(100.02, 6)
    expect(view.pocVolume).toBe(54)
    // 总量守恒
    expect(view.levels.reduce((s, l) => s + l.bidVolume, 0)).toBe(60)
  })

  it('降序输入(宿主 orderflow-data 约定)保持降序输出,不翻转方向', () => {
    const bar = makeBar([
      [14, 1, 1],
      [13, 2, 2],
      [12, 3, 3],
      [11, 4, 4],
      [10, 5, 5],
    ])
    const view = groupFootprintLevels(bar, 1, 2)
    // 桶:14=[14], 12=[12,13], 10=[10,11]
    expect(view.levels.map((l) => l.price)).toEqual([14, 12, 10])
    for (let i = 1; i < view.levels.length; i++) {
      expect(view.levels[i].price).toBeLessThan(view.levels[i - 1].price)
    }
    // 总量守恒
    expect(view.levels.reduce((s, l) => s + l.bidVolume, 0)).toBe(15)
    expect(view.levels.reduce((s, l) => s + l.askVolume, 0)).toBe(15)
  })

  it('grouping=3 覆盖 3 档,奇数分桶边界正确', () => {
    const bar = makeBar([
      [10, 1, 1],
      [11, 1, 1],
      [12, 1, 1],
      [13, 1, 1],
      [14, 1, 1],
    ])
    const view = groupFootprintLevels(bar, 1, 3)
    // 桶:9=[10,11]? 不对——tickIdx 10→floor(10/3)*3=9→9; 11→9; 12→12; 13→12; 14→12
    // 即 [10,11]→9, [12,13,14]→12
    expect(view.levels).toEqual([
      { price: 9, bidVolume: 2, askVolume: 2 },
      { price: 12, bidVolume: 3, askVolume: 3 },
    ])
  })
})

describe('groupFootprintLevels · trades / dwellMs（CERE-328）', () => {
  it('桶内 trades 求和、dwellMs 取最大；未提供时字段缺省', () => {
    const bar = makeBar([
      [10, 1, 1],
      [11, 1, 1],
      [12, 1, 1],
      [13, 1, 1],
    ])
    bar.levels[0].trades = 3
    bar.levels[0].dwellMs = 500
    bar.levels[1].trades = 2
    bar.levels[1].dwellMs = 1500
    const view = groupFootprintLevels(bar, 1, 2)
    const low = view.levels.find((l) => l.price === 10)!
    const high = view.levels.find((l) => l.price === 12)!
    expect(low.trades).toBe(5)
    expect(low.dwellMs).toBe(1500)
    expect(high.trades).toBeUndefined()
    expect(high.dwellMs).toBeUndefined()
  })
})
