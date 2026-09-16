// imbalance.test.ts —— Footprint 失衡圆点(Phase 1.2)纯函数单测。
//
// 验收锚点：
//  - diagonal：本档 ask vs 更低价相邻档 bid（buy）、本档 bid vs 更高价相邻档 ask（sell）；
//  - horizontal：同档 bid vs ask；
//  - 比值 ≥ ratio 命中（≥ 边界）；ignoreZeroValues/volumeFilter/minimumDifference 过滤；
//  - stacked：同侧连续 ≥ stackedMinCount 档；
//  - max-age：距最新 bar 超窗口的 bar 不产点；
//  - 顺序自适应：降序（宿主约定）与升序输入给出同一组 (price, side)。

import { describe, expect, it } from 'vitest'
import { computeBarImbalances, computeImbalanceDots } from './imbalance'
import type { FootprintBar, FootprintLevel } from './types'

function levels(rows: [price: number, bid: number, ask: number][]): FootprintLevel[] {
  return rows.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
}

function makeBar(time: number, rows: [price: number, bid: number, ask: number][]): FootprintBar {
  const ls = levels(rows)
  const bidVolume = ls.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = ls.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: ls[0]?.price ?? 0,
    high: Math.max(...ls.map((l) => l.price), 0),
    low: Math.min(...ls.map((l) => l.price), 0),
    close: ls[ls.length - 1]?.price ?? 0,
    levels: ls,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: 0,
    pocVolume: 0,
  }
}

describe('computeBarImbalances（diagonal，宿主 orderflow-data 降序约定）', () => {
  it('buy：本档 ask 相对更低价相邻档 bid 达阈值', () => {
    const ls = levels([
      [102, 2, 100], // 大 ask 压在上方
      [101, 1, 1],
      [100, 1, 1],
    ])
    const r = computeBarImbalances(ls, { method: 'diagonal', ratio: 3 })
    expect(r).toEqual([{ price: 102, side: 'buy', ratio: 100, isStacked: false }])
  })

  it('sell：本档 bid 相对更高价相邻档 ask 达阈值', () => {
    const ls = levels([
      [102, 1, 1],
      [101, 100, 1], // 大 bid 托在中位
      [100, 1, 1],
    ])
    const r = computeBarImbalances(ls, { method: 'diagonal', ratio: 3 })
    expect(r).toEqual([{ price: 101, side: 'sell', ratio: 100, isStacked: false }])
  })

  it('比值恰好等于 ratio 也算命中（≥ 边界）', () => {
    const ls = levels([
      [102, 2, 6],
      [101, 2, 1],
      [100, 2, 1],
    ])
    // 6 / 2 = 3.0 恰达阈值
    const r = computeBarImbalances(ls, { method: 'diagonal', ratio: 3 })
    expect(r).toEqual([{ price: 102, side: 'buy', ratio: 3, isStacked: false }])
  })

  it('升序输入与降序输入给出同一组 (price, side)（顺序自适应）', () => {
    const desc = levels([
      [102, 2, 100],
      [101, 1, 1],
      [100, 1, 1],
    ])
    const asc = levels([
      [100, 1, 1],
      [101, 1, 1],
      [102, 2, 100],
    ])
    const a = computeBarImbalances(desc, { method: 'diagonal', ratio: 3 }).map((r) => [r.price, r.side])
    const b = computeBarImbalances(asc, { method: 'diagonal', ratio: 3 }).map((r) => [r.price, r.side])
    expect(b).toEqual(a)
  })
})

describe('computeBarImbalances（horizontal + 过滤）', () => {
  // CERE-344：horizontal 的 buy/sell 与 diagonal 同向——buy = askVolume（主动买）占优，sell = bidVolume（主动卖）占优
  it('horizontal：同档 bid ≥ ask × ratio → sell（主动卖占优）', () => {
    const ls = levels([[100, 100, 1]])
    expect(computeBarImbalances(ls, { method: 'horizontal', ratio: 3 })).toEqual([
      { price: 100, side: 'sell', ratio: 100, isStacked: false },
    ])
  })

  it('horizontal：同档 ask ≥ bid × ratio → buy（主动买占优）', () => {
    const ls = levels([[100, 1, 100]])
    expect(computeBarImbalances(ls, { method: 'horizontal', ratio: 3 })).toEqual([
      { price: 100, side: 'buy', ratio: 100, isStacked: false },
    ])
  })

  it('ignoreZeroValues=true 时分母为 0 跳过（不产生无穷比误判）', () => {
    const ls = levels([
      [102, 0, 50], // bid 为 0，ignoreZeroValues 应跳过
      [101, 0, 0],
      [100, 0, 0],
    ])
    expect(computeBarImbalances(ls, { method: 'diagonal', ratio: 3, ignoreZeroValues: true })).toEqual([])
  })

  it('volumeFilter：双边量之和低于阈值不参与判定', () => {
    const ls = levels([
      [102, 2, 10], // total 12 < volumeFilter 20
      [101, 1, 1],
      [100, 1, 1],
    ])
    expect(computeBarImbalances(ls, { method: 'diagonal', ratio: 3, volumeFilter: 20 })).toEqual([])
    expect(computeBarImbalances(ls, { method: 'diagonal', ratio: 3, volumeFilter: 11 })).toHaveLength(1)
  })

  it('minimumDifference：比值达标但绝对差值过小不触发', () => {
    const ls = levels([
      [102, 2, 8], // 8/2 = 4 ≥ 3，但 8-2=6 < minimumDifference 10
      [101, 1, 1],
      [100, 1, 1],
    ])
    expect(computeBarImbalances(ls, { method: 'diagonal', ratio: 3, minimumDifference: 10 })).toEqual([])
    expect(computeBarImbalances(ls, { method: 'diagonal', ratio: 3, minimumDifference: 5 })).toHaveLength(1)
  })
})

describe('stacked 叠加判定', () => {
  it('同侧连续 3 档达标 → 全部标 isStacked', () => {
    const ls = levels([
      [104, 1, 90],
      [103, 1, 90],
      [102, 1, 90],
      [101, 1, 1],
    ])
    const r = computeBarImbalances(ls, { method: 'diagonal', ratio: 3, stackedMinCount: 3 })
    expect(r).toHaveLength(3)
    for (const im of r) expect(im.isStacked).toBe(true)
  })

  it('连续不足 stackedMinCount → 不标 isStacked', () => {
    const ls = levels([
      [103, 1, 90],
      [102, 1, 90],
      [101, 1, 1],
    ])
    const r = computeBarImbalances(ls, { method: 'diagonal', ratio: 3, stackedMinCount: 3 })
    expect(r).toHaveLength(2)
    for (const im of r) expect(im.isStacked).toBe(false)
  })
})

describe('computeImbalanceDots（跨 bar + max-age 窗口）', () => {
  const strong = (time: number): FootprintBar =>
    makeBar(time, [
      [102, 2, 100],
      [101, 1, 1],
      [100, 1, 1],
    ])
  const weak = (time: number): FootprintBar =>
    makeBar(time, [
      [102, 10, 12],
      [101, 10, 12],
      [100, 10, 12],
    ])

  it('只对距最新 bar ≤ maxAge 根的 bar 产点', () => {
    const bars = [strong(1000), strong(1060), strong(1120)] // 最新是 1120
    const all = computeImbalanceDots(bars, { method: 'diagonal', ratio: 3, maxAge: 100 })
    expect(all).toHaveLength(3)
    expect(all.map((d) => d.barTime).sort()).toEqual([1000, 1060, 1120])

    const near = computeImbalanceDots(bars, { method: 'diagonal', ratio: 3, maxAge: 1 })
    // 仅最新 1 根（1120）+ 前面 1 根（1060）
    expect(near.map((d) => d.barTime).sort()).toEqual([1060, 1120])

    const onlyLast = computeImbalanceDots(bars, { method: 'diagonal', ratio: 3, maxAge: 0 })
    expect(onlyLast.map((d) => d.barTime)).toEqual([1120])
  })

  it('无失衡的 bar 不产点', () => {
    expect(computeImbalanceDots([weak(1000)], { method: 'diagonal', ratio: 3, maxAge: 0 })).toEqual([])
  })

  it('空输入返回空数组', () => {
    expect(computeImbalanceDots([], { maxAge: 0 })).toEqual([])
  })
})
