// volume-profile.test.ts —— VRPOC 量分布(Phase 1.3)纯函数单测。
//
// 验收锚点：
//  - 足迹档位量（bid+ask）落桶，空量档不产生空桶；
//  - POC = 量最大桶，isPoc 仅标在该桶；
//  - 价值区从 POC 贪心扩张至 ≥70% 总量（对齐宿主 vrvp-primitive.ts 的 VA_RATIO）；
//  - 空输入 / 退化 bar（low===high）不崩溃，返回空或合法 profile。

import { describe, expect, it } from 'vitest'
import { buildVolumeProfile } from './volume-profile'
import type { FootprintBar } from './types'

function makeBar(time: number, rows: [price: number, bid: number, ask: number][]): FootprintBar {
  const levels = rows.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const bidVolume = levels.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = levels.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: levels[0]?.price ?? 0,
    high: levels.length ? Math.max(...levels.map((l) => l.price)) : 0,
    low: levels.length ? Math.min(...levels.map((l) => l.price)) : 0,
    close: levels[levels.length - 1]?.price ?? 0,
    levels,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: 0,
    pocVolume: 0,
  }
}

const TICK = 1
const T0 = 1_700_000_000

describe('buildVolumeProfile', () => {
  it('空输入返回空 profile', () => {
    expect(buildVolumeProfile([], TICK)).toEqual({ bins: [], pocPrice: 0, maxVol: 0 })
  })

  it('足迹档位量落桶：每档量 = bid+ask，POC 取量最大桶', () => {
    const bar = makeBar(T0, [
      [100, 10, 0], // total 10
      [101, 20, 20], // total 40 → POC
      [102, 30, 0], // total 30
      [103, 20, 0], // total 20
    ])
    const p = buildVolumeProfile([bar], TICK)
    // 4 个不同价格 → 4 个非空桶（binSize=(103-100)/64≈0.047，价格间隔 1 必然各自落桶）
    expect(p.bins).toHaveLength(4)
    const volumes = p.bins.map((b) => b.volume).sort((a, b) => a - b)
    expect(volumes).toEqual([10, 20, 30, 40])
    // POC = 量最大桶（101 档，40）
    expect(p.maxVol).toBe(40)
    // POC 桶心 = 容纳 101 档的桶中心（binSize=(103-100)/64≈0.047，容差断言）
    expect(p.pocPrice).toBeCloseTo(101, 1)
    expect(p.bins.filter((b) => b.isPoc)).toHaveLength(1)
    expect(p.bins.find((b) => b.isPoc)?.volume).toBe(40)
    // 总量守恒（各桶之和 = 全部档位量之和）
    const sum = p.bins.reduce((s, b) => s + b.volume, 0)
    expect(sum).toBe(100)
  })

  it('价值区从 POC 贪心扩张到 ≥70% 总量', () => {
    const bar = makeBar(T0, [
      [100, 10, 0], // total 10
      [101, 20, 20], // total 40 → POC
      [102, 30, 0], // total 30
      [103, 20, 0], // total 20
    ])
    const p = buildVolumeProfile([bar], TICK)
    // 总量 100 → 目标 70：POC(101)=40，向上一档(102)=30 → 恰好 70
    const vaBins = p.bins.filter((b) => b.isVa)
    expect(vaBins).toHaveLength(2)
    const vaVol = vaBins.reduce((s, b) => s + b.volume, 0)
    expect(vaVol).toBe(70)
    // POC 一定在价值区内
    expect(p.bins.find((b) => b.isPoc)?.isVa).toBe(true)
  })

  it('空量档不产生空桶', () => {
    const bar = makeBar(T0, [
      [100, 0, 0], // 空档
      [101, 5, 5],
      [102, 0, 0], // 空档
    ])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins).toHaveLength(1)
    expect(p.bins[0].volume).toBe(10)
    expect(p.bins[0].isPoc).toBe(true)
  })

  it('退化 bar（low===high）不崩溃且产出合法 profile', () => {
    const bar = makeBar(T0, [[100, 4, 6]])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins.length).toBeGreaterThan(0)
    expect(p.bins[0].volume).toBe(10)
    expect(p.bins[0].isPoc).toBe(true)
    expect(p.maxVol).toBe(10)
  })

  it('多 bar 累加：同档量跨 bar 求和', () => {
    const a = makeBar(T0, [[100, 10, 0]])
    const b = makeBar(T0 + 60, [[100, 20, 0]])
    const p = buildVolumeProfile([a, b], TICK)
    expect(p.bins).toHaveLength(1)
    expect(p.bins[0].volume).toBe(30)
  })
})
