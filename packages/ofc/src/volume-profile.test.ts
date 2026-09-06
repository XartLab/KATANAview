// volume-profile.test.ts —— VRVP 量分布（CERE-347）纯函数单测。
//
// 验收锚点：
//  - 足迹档位量（bid+ask）落桶，bin 对齐 tick 网格（bin 中心 = 价格档），空量档不产生空桶；
//  - POC = 总量最大桶，isPoc 仅标在该桶；四种 profile type 只改条长权重 value，POC 不变；
//  - 价值区从 POC 贪心扩张至 ≥ valueAreaPct%（默认 70），VAH/VAL 为行外沿；
//  - 三档饱和：POC ±1 行 tier 2、≥ 50% 最大量 tier 1、其余 0；
//  - HVN/LVN：非空行序列上的局部极大/极小（POC 不重复标 HVN；带占比门槛）；
//  - 范围选择：visible / session（UTC 日）/ fixed（两根 bar 时间，顺序无关，未设置退回 visible）；
//  - 空输入 / 退化 bar（low===high）不崩溃。

import { describe, expect, it } from 'vitest'
import {
  buildVolumeProfile,
  clampValueAreaPct,
  DEFAULT_VALUE_AREA_PCT,
  HIGH_VOLUME_RATIO,
  HVN_MIN_RATIO,
  selectProfileBars,
  sessionStartOf,
  SESSION_SECONDS,
  valueAreaBounds,
  type VrvpType,
} from './volume-profile'
import type { FootprintBar } from './types'

function makeBar(time: number, rows: Array<[price: number, bid: number, ask: number, trades?: number]>): FootprintBar {
  const levels = rows.map(([price, bidVolume, askVolume, trades]) => (trades === undefined ? { price, bidVolume, askVolume } : { price, bidVolume, askVolume, trades }))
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

/** 四档：100=10 / 101=40（POC）/ 102=30 / 103=20，总量 100 */
const FOUR = () => makeBar(T0, [
  [100, 10, 0],
  [101, 20, 20],
  [102, 30, 0],
  [103, 20, 0],
])

describe('buildVolumeProfile', () => {
  it('空输入返回空 profile', () => {
    expect(buildVolumeProfile([], TICK)).toMatchObject({ type: 'volume', bins: [], pocPrice: 0, maxVol: 0, vah: 0, val: 0, totalVolume: 0 })
    expect(buildVolumeProfile([], TICK, { type: 'trades' }).type).toBe('trades')
  })

  it('足迹档位量落桶：每档量 = bid+ask，bin 中心对齐价格档，POC 取量最大桶', () => {
    const p = buildVolumeProfile([FOUR()], TICK)
    expect(p.bins).toHaveLength(4)
    expect(p.binSize).toBe(1)
    expect(p.bins.map((b) => b.price)).toEqual([100, 101, 102, 103])
    expect(p.bins.map((b) => b.volume)).toEqual([10, 40, 30, 20])
    expect(p.maxVol).toBe(40)
    expect(p.pocPrice).toBe(101)
    expect(p.bins.filter((b) => b.isPoc)).toHaveLength(1)
    expect(p.bins.find((b) => b.isPoc)?.volume).toBe(40)
    expect(p.totalVolume).toBe(100)
    expect(p.bins.reduce((s, b) => s + b.volume, 0)).toBe(100)
  })

  it('bin 宽度对齐 tick：tick=0.01 的档位各自落桶且中心 = 档位价', () => {
    const bar = makeBar(T0, [
      [100.0, 1, 0],
      [100.01, 2, 0],
      [100.03, 3, 0],
      [100.05, 4, 0],
    ])
    const p = buildVolumeProfile([bar], 0.01)
    expect(p.binSize).toBeCloseTo(0.01, 9)
    expect(p.bins).toHaveLength(4)
    expect(p.bins.map((b) => b.price).map((x) => Number(x.toFixed(6)))).toEqual([100.0, 100.01, 100.03, 100.05])
    expect(p.bins.map((b) => b.volume)).toEqual([1, 2, 3, 4])
  })

  it('价值区从 POC 贪心扩张到 ≥70% 总量；VAH/VAL 为行外沿', () => {
    const p = buildVolumeProfile([FOUR()], TICK)
    // 总量 100 → 目标 70：POC(101)=40，向上一档(102)=30 → 恰好 70
    const vaBins = p.bins.filter((b) => b.isVa)
    expect(vaBins.map((b) => b.price)).toEqual([101, 102])
    expect(vaBins.reduce((s, b) => s + b.volume, 0)).toBe(70)
    expect(p.bins.find((b) => b.isPoc)?.isVa).toBe(true)
    expect(p.val).toBe(100.5)
    expect(p.vah).toBe(102.5)
  })

  it('valueAreaBounds（CERE-331 抽出的共用贪心，bar 级 VA 同口径）：相等取上侧、越界钳位、空输入', () => {
    expect(valueAreaBounds([10, 40, 30, 20], 1, 70)).toEqual({ lo: 1, hi: 2 })
    expect(valueAreaBounds([10, 40, 30, 20], 1, 100)).toEqual({ lo: 0, hi: 3 })
    expect(valueAreaBounds([10, 40, 30, 20], 1, 1)).toEqual({ lo: 1, hi: 1 })
    expect(valueAreaBounds([10, 40, 30, 20], 1, 500)).toEqual({ lo: 0, hi: 3 })
    // 上下相等（10 / 10）→ 先并入上侧
    expect(valueAreaBounds([10, 30, 10], 1, 70)).toEqual({ lo: 1, hi: 2 })
    expect(valueAreaBounds([], 0, 70)).toEqual({ lo: 0, hi: 0 })
    // 与 buildVolumeProfile 的 isVa 行一致
    const p = buildVolumeProfile([FOUR()], TICK)
    const { lo, hi } = valueAreaBounds(p.bins.map((b) => b.volume), p.bins.findIndex((b) => b.isPoc), 70)
    expect(p.bins.map((b) => b.isVa)).toEqual(p.bins.map((_, i) => i >= lo && i <= hi))
  })

  it('valueAreaPct 可配：100 覆盖全部行，1 只剩 POC 行；越界值钳到 1–100', () => {
    const all = buildVolumeProfile([FOUR()], TICK, { valueAreaPct: 100 })
    expect(all.bins.every((b) => b.isVa)).toBe(true)
    expect(all.val).toBe(99.5)
    expect(all.vah).toBe(103.5)
    const poc = buildVolumeProfile([FOUR()], TICK, { valueAreaPct: 1 })
    expect(poc.bins.filter((b) => b.isVa).map((b) => b.price)).toEqual([101])
    expect(poc.val).toBe(100.5)
    expect(poc.vah).toBe(101.5)
    expect(clampValueAreaPct(0)).toBe(1)
    expect(clampValueAreaPct(150)).toBe(100)
    expect(clampValueAreaPct(NaN)).toBe(DEFAULT_VALUE_AREA_PCT)
    expect(clampValueAreaPct(undefined)).toBe(DEFAULT_VALUE_AREA_PCT)
  })

  it('四种 profile type：条长权重 value 各异，POC / VA 永远按总量', () => {
    const bar = makeBar(T0, [
      [100, 10, 0, 1], // vol 10, delta −10, trades 1
      [101, 5, 15, 4], // vol 20, delta +10, trades 4 → POC
      [102, 12, 3, 2], // vol 15, delta −9, trades 2
    ])
    const expectValues: Record<VrvpType, number[]> = {
      volume: [10, 20, 15],
      delta: [10, 10, 9],
      bidAsk: [10, 20, 15],
      trades: [1, 4, 2],
    }
    for (const type of Object.keys(expectValues) as VrvpType[]) {
      const p = buildVolumeProfile([bar], TICK, { type })
      expect(p.type).toBe(type)
      expect(p.bins.map((b) => b.value), type).toEqual(expectValues[type])
      expect(p.maxVol, type).toBe(Math.max(...expectValues[type]))
      expect(p.pocPrice, type).toBe(101)
      expect(p.bins.map((b) => b.isPoc), type).toEqual([false, true, false])
    }
    const ba = buildVolumeProfile([bar], TICK, { type: 'bidAsk' })
    expect(ba.bins.map((b) => [b.bid, b.ask])).toEqual([
      [10, 0],
      [5, 15],
      [12, 3],
    ])
    expect(ba.bins.map((b) => b.delta)).toEqual([-10, 10, -9])
    expect(ba.bins.map((b) => b.trades)).toEqual([1, 4, 2])
  })

  it('trades 缺省时按 0 计，trades 型 value 全 0 但 POC 仍按总量', () => {
    const p = buildVolumeProfile([FOUR()], TICK, { type: 'trades' })
    expect(p.bins.map((b) => b.value)).toEqual([0, 0, 0, 0])
    expect(p.maxVol).toBe(0)
    expect(p.pocPrice).toBe(101)
  })

  it('三档饱和：POC ±1 行 tier 2，≥ 50% 最大量 tier 1，其余 0', () => {
    const bar = makeBar(T0, [
      [100, 10, 0],
      [101, 30, 0],
      [102, 5, 0],
      [103, 40, 0], // POC
      [104, 8, 0],
      [105, 25, 0],
      [106, 10, 0],
    ])
    const p = buildVolumeProfile([bar], TICK)
    expect(HIGH_VOLUME_RATIO).toBe(0.5)
    expect(p.bins.map((b) => b.tier)).toEqual([0, 1, 2, 2, 2, 1, 0])
    expect(p.bins.find((b) => b.isPoc)?.tier).toBe(2)
  })

  it('HVN/LVN：非空行序列上的局部极大/极小；POC 不标 HVN；边缘行不判', () => {
    const bar = makeBar(T0, [
      [100, 10, 0],
      [101, 30, 0], // 局部极大（10 < 30 > 5）→ HVN
      [102, 5, 0], // 局部极小 → LVN
      [103, 40, 0], // POC：不标 HVN
      [104, 8, 0], // 局部极小 → LVN
      [105, 25, 0], // 局部极大 → HVN
      [106, 10, 0], // 边缘
    ])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins.map((b) => b.hvn)).toEqual([false, true, false, false, false, true, false])
    expect(p.bins.map((b) => b.lvn)).toEqual([false, false, true, false, true, false, false])
  })

  it('HVN 门槛：局部极大但不足最大量 30% 不算 HVN；LVN 需 ≤ 70% 最大量', () => {
    expect(HVN_MIN_RATIO).toBe(0.3)
    const bar = makeBar(T0, [
      [100, 40, 0], // POC
      [101, 2, 0], // 局部极小 → LVN
      [102, 3, 0], // 局部极大但 3 < 12 → 不是 HVN
      [103, 1, 0],
    ])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins.map((b) => b.hvn)).toEqual([false, false, false, false])
    expect(p.bins.map((b) => b.lvn)).toEqual([false, true, false, false])
  })

  it('空量档不产生空桶', () => {
    const bar = makeBar(T0, [
      [100, 0, 0],
      [101, 5, 5],
      [102, 0, 0],
    ])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins).toHaveLength(1)
    expect(p.bins[0].volume).toBe(10)
    expect(p.bins[0].isPoc).toBe(true)
  })

  it('退化 bar（low===high）不崩溃且产出合法 profile', () => {
    const bar = makeBar(T0, [[100, 4, 6]])
    const p = buildVolumeProfile([bar], TICK)
    expect(p.bins).toHaveLength(1)
    expect(p.bins[0]).toMatchObject({ price: 100, volume: 10, isPoc: true, isVa: true, tier: 2 })
    expect(p.maxVol).toBe(10)
    expect(p.val).toBe(99.5)
    expect(p.vah).toBe(100.5)
  })

  it('多 bar 累加：同档量跨 bar 求和', () => {
    const a = makeBar(T0, [[100, 10, 0]])
    const b = makeBar(T0 + 60, [[100, 20, 0]])
    const p = buildVolumeProfile([a, b], TICK)
    expect(p.bins).toHaveLength(1)
    expect(p.bins[0].volume).toBe(30)
  })
})

describe('selectProfileBars / sessionStartOf', () => {
  const dayStart = sessionStartOf(T0)
  const bars = [
    makeBar(dayStart - 3600, [[100, 1, 0]]), // 前一日
    makeBar(dayStart, [[100, 1, 0]]),
    makeBar(T0, [[100, 1, 0]]),
    makeBar(T0 + 60, [[100, 1, 0]]),
  ]

  it('sessionStartOf = UTC 日起点', () => {
    expect(SESSION_SECONDS).toBe(86_400)
    expect(dayStart % 86_400).toBe(0)
    expect(dayStart).toBeLessThanOrEqual(T0)
    expect(T0 - dayStart).toBeLessThan(86_400)
  })

  it('visible：按 [startIdx, endIdx) 切片', () => {
    expect(selectProfileBars(bars, 'visible', { startIdx: 1, endIdx: 3 }).map((b) => b.time)).toEqual([dayStart, T0])
    expect(selectProfileBars(bars, 'visible', { startIdx: -5, endIdx: 99 })).toHaveLength(4)
  })

  it('session：最后一根 bar 所在 UTC 日的全部 bar（含日起点）', () => {
    expect(selectProfileBars(bars, 'session', { startIdx: 0, endIdx: 1 }).map((b) => b.time)).toEqual([dayStart, T0, T0 + 60])
  })

  it('fixed：两根 bar 时间之间（含端点、顺序无关）；未设置时退回 visible', () => {
    expect(selectProfileBars(bars, 'fixed', { startIdx: 0, endIdx: 4, fixedFrom: T0, fixedTo: T0 + 60 }).map((b) => b.time)).toEqual([T0, T0 + 60])
    expect(selectProfileBars(bars, 'fixed', { startIdx: 0, endIdx: 4, fixedFrom: T0 + 60, fixedTo: T0 }).map((b) => b.time)).toEqual([T0, T0 + 60])
    expect(selectProfileBars(bars, 'fixed', { startIdx: 3, endIdx: 4 }).map((b) => b.time)).toEqual([T0 + 60])
  })

  it('空 bars 恒返回空', () => {
    expect(selectProfileBars([], 'session', { startIdx: 0, endIdx: 0 })).toEqual([])
  })
})
