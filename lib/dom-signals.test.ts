// dom-signals.test.ts —— Phase 2.1 信号检测器确定性单测
// fixture dom lane 是随机游走，信号易误报 → 用手工构造历史验证判定语义，而非依赖统计。

import { describe, expect, it } from 'vitest'
import { DomHistory } from './dom-history'
import {
  computeAbsorption,
  computeAggressiveTrades,
  computeDomSignals,
  computeDomVolumeAccumulator,
  computeGaps,
  computeObi,
  computeSpoofing,
  computeWalls,
  DOM_SIGNAL_DEFAULTS,
} from './dom-signals'

const TICK = 1

// 辅助：造一个"best 处只有 100 一个价位"的簿，模拟该档样本环
function levelOnly(history: DomHistory, samples: Array<[number, number]>, price = 100): void {
  // samples: [bid, ask] 序列，时间递增
  for (const [bid, ask] of samples) history.pushLevel(price, bid, ask)
}

describe('computeObi', () => {
  it('买卖均衡 → ratio ≈ 0', () => {
    const h = new DomHistory()
    h.pushLevel(100, 50, 0) // best bid
    h.pushLevel(99, 30, 0)
    h.pushLevel(101, 0, 50) // best ask
    h.pushLevel(102, 0, 30)
    const obi = computeObi(h)
    expect(obi).not.toBeNull()
    expect(obi!.bid).toBe(80)
    expect(obi!.ask).toBe(80)
    expect(obi!.ratio).toBeCloseTo(0)
  })

  it('买压强 → ratio 显著为正', () => {
    const h = new DomHistory()
    h.pushLevel(100, 90, 0)
    h.pushLevel(99, 70, 0)
    h.pushLevel(101, 0, 5)
    h.pushLevel(102, 0, 5)
    expect(computeObi(h)!.ratio).toBeGreaterThan(0.8)
  })

  it('单边簿（无 ask）→ null', () => {
    const h = new DomHistory()
    h.pushLevel(100, 50, 0)
    h.pushLevel(99, 30, 0)
    expect(computeObi(h)).toBeNull()
  })

  it('只取 best 上 N 档（obiLevels=1）', () => {
    const h = new DomHistory()
    h.pushLevel(100, 40, 0)
    h.pushLevel(99, 100, 0)
    h.pushLevel(101, 0, 60)
    h.pushLevel(102, 0, 100)
    const obi = computeObi(h, 1)
    expect(obi!.bid).toBe(40)
    expect(obi!.ask).toBe(60)
  })
})

describe('computeSpoofing', () => {
  it('尖峰后撤单（大单瞬现又撤）→ 触发', () => {
    const h = new DomHistory()
    // best bid=100：小 → 小 → 尖峰 100 → 撤到 1
    levelOnly(h, [
      [1, 0],
      [1, 0],
      [100, 0],
      [1, 0],
    ])
    const spoofs = computeSpoofing(TICK, h, DOM_SIGNAL_DEFAULTS)
    expect(spoofs.length).toBe(1)
    expect(spoofs[0]).toMatchObject({ price: 100, side: 'bid', spike: 100, latest: 1 })
  })

  it('挂大单但未撤（最新仍是尖峰）→ 不触发', () => {
    const h = new DomHistory()
    levelOnly(h, [
      [1, 0],
      [1, 0],
      [1, 0],
      [100, 0],
    ])
    expect(computeSpoofing(TICK, h, DOM_SIGNAL_DEFAULTS)).toEqual([])
  })

  it('平稳簿无尖峰 → 不触发', () => {
    const h = new DomHistory()
    levelOnly(h, [
      [3, 0],
      [4, 0],
      [3, 0],
      [5, 0],
    ])
    expect(computeSpoofing(TICK, h, DOM_SIGNAL_DEFAULTS)).toEqual([])
  })

  it('尖峰只出现在远离 best 的价位 → 不触发（须 in best range）', () => {
    const h = new DomHistory()
    h.pushLevel(105, 10, 0) // best bid（挂单量>0 使 105 成为 best）
    // 100 距 best 5 tick > bestRangeTicks=1
    for (const [bid, ask] of [
      [1, 0],
      [1, 0],
      [100, 0],
      [1, 0],
    ])
      h.pushLevel(100, bid, ask)
    expect(computeSpoofing(TICK, h, DOM_SIGNAL_DEFAULTS)).toEqual([])
  })
})

describe('computeAbsorption', () => {
  it('价不动 + 某档反复成交 → 触发', () => {
    const h = new DomHistory()
    // 最近 6 笔全在 100 附近成交（价不动），其中 100 档积累大量
    for (let i = 0; i < 3; i++) {
      h.pushPrint(100, 5, 'buy')
      h.pushPrint(100, 5, 'sell')
    }
    const abs = computeAbsorption(TICK, h, DOM_SIGNAL_DEFAULTS)
    expect(abs).not.toBeNull()
    expect(abs!.price).toBe(100)
    expect(abs!.volume).toBe(30)
  })

  it('价在动（跨度 > absorptionRangeTicks）→ null', () => {
    const h = new DomHistory()
    h.pushPrint(100, 5, 'buy')
    h.pushPrint(101, 5, 'buy')
    h.pushPrint(102, 5, 'buy')
    h.pushPrint(103, 5, 'buy')
    h.pushPrint(104, 5, 'buy') // 跨度 4 > 3
    expect(computeAbsorption(TICK, h, DOM_SIGNAL_DEFAULTS)).toBeNull()
  })

  it('成交不足 absorptionMinPrints → null', () => {
    const h = new DomHistory()
    h.pushPrint(100, 5, 'buy')
    expect(computeAbsorption(TICK, h, DOM_SIGNAL_DEFAULTS)).toBeNull()
  })
})

describe('computeWalls', () => {
  it('全簿均值 4× 的静止大单 → 标记', () => {
    const h = new DomHistory()
    h.pushLevel(99, 5, 0)
    h.pushLevel(100, 5, 0)
    h.pushLevel(101, 0, 5)
    h.pushLevel(102, 0, 5)
    h.pushLevel(103, 0, 100) // 均值 (5×4+100)/5=24，4×=96，100 ≥ 96 ✓
    const walls = computeWalls(h, DOM_SIGNAL_DEFAULTS)
    expect(walls.length).toBe(1)
    expect(walls[0]).toMatchObject({ price: 103, size: 100, side: 'ask' })
  })

  it('全部小单 → 空', () => {
    const h = new DomHistory()
    for (const p of [99, 100, 101, 102]) h.pushLevel(p, 2, 2)
    expect(computeWalls(h, DOM_SIGNAL_DEFAULTS)).toEqual([])
  })
})

describe('computeGaps', () => {
  it('bid 侧缺档（100 与 98 之间跳 99）→ 缺口', () => {
    const h = new DomHistory()
    h.pushLevel(100, 10, 0)
    h.pushLevel(98, 10, 0) // 缺 99
    h.pushLevel(101, 0, 10)
    h.pushLevel(102, 0, 10)
    // 默认 gapTicks=3（2 tick 不算缺口）→ 收窄到 1 来暴露缺档
    const gaps = computeGaps(TICK, h, { ...DOM_SIGNAL_DEFAULTS, gapTicks: 1 })
    expect(gaps.some((g) => g.side === 'bid' && g.gapTicks >= 1)).toBe(true)
  })

  it('连续簿无缺口 → 空', () => {
    const h = new DomHistory()
    h.pushLevel(99, 10, 0)
    h.pushLevel(100, 10, 0)
    h.pushLevel(101, 0, 10)
    h.pushLevel(102, 0, 10)
    expect(computeGaps(TICK, h, DOM_SIGNAL_DEFAULTS)).toEqual([])
  })

  it('价差过大（spread）→ spread 缺口', () => {
    const h = new DomHistory()
    h.pushLevel(100, 10, 0)
    h.pushLevel(105, 0, 10) // 价差 5 > 3
    const gaps = computeGaps(TICK, h, DOM_SIGNAL_DEFAULTS)
    expect(gaps.some((g) => g.side === 'spread' && g.gapTicks === 5)).toBe(true)
  })
})

describe('computeAggressiveTrades / computeDomVolumeAccumulator', () => {
  it('滚动窗口买卖量', () => {
    const h = new DomHistory({ printCapacity: 100 })
    h.pushPrint(100, 10, 'buy')
    h.pushPrint(100, 4, 'sell')
    h.pushPrint(101, 2, 'buy')
    const agg = computeAggressiveTrades(h, DOM_SIGNAL_DEFAULTS)
    expect(agg).toMatchObject({ buyVol: 12, sellVol: 4, net: 8, count: 3 })
  })

  it('累计 delta = 主动买 - 主动卖（有界环内）', () => {
    const h = new DomHistory()
    h.pushPrint(100, 10, 'buy')
    h.pushPrint(100, 4, 'sell')
    h.pushPrint(100, 2, 'sell')
    expect(computeDomVolumeAccumulator(h)).toBe(4)
  })
})

describe('computeDomSignals 总入口', () => {
  it('空历史 → 各分量安全空值（不抛）', () => {
    const h = new DomHistory()
    const s = computeDomSignals(TICK, h)
    expect(s.obi).toBeNull()
    expect(s.spoofing).toEqual([])
    expect(s.absorption).toBeNull()
    expect(s.walls).toEqual([])
    expect(s.gaps).toEqual([])
    expect(s.domDelta).toBe(0)
  })

  it('一帧同时出多类信号', () => {
    const h = new DomHistory()
    // 簿：best bid 100（挂尖峰又撤）、wall 在 ask 103、缺 99
    for (const [bid, ask] of [
      [1, 0],
      [1, 0],
      [100, 0],
      [1, 0],
    ])
      h.pushLevel(100, bid, ask)
    h.pushLevel(95, 10, 0) // 缺 96-99 → bid 缺口 5 tick > 3
    h.pushLevel(101, 0, 10)
    h.pushLevel(102, 0, 10)
    h.pushLevel(103, 0, 200) // 全簿均值 (10+1+10+10+200)/5=46.2，4×=184.8，200 ✓
    // 成交全在 100（价不动）→ absorption
    for (let i = 0; i < 3; i++) {
      h.pushPrint(100, 5, 'buy')
      h.pushPrint(100, 5, 'sell')
    }
    const s = computeDomSignals(TICK, h)
    expect(s.spoofing.length).toBe(1)
    expect(s.walls.length).toBe(1)
    expect(s.absorption).not.toBeNull()
    expect(s.gaps.some((g) => g.side === 'bid')).toBe(true)
    expect(s.domDelta).toBe(0)
  })
})
