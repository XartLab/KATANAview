// signals.test.ts —— 6 种 TapeDelta 信号检测（PRD signal-markers.md §3）与 CVD（cvd-indicator.md §2.3）的纯函数回归。
import { describe, expect, it } from 'vitest'
import { computeCvd } from './cvd'
import { computeImbalanceDots } from './imbalance'
import {
  computeAtr,
  computeSignals,
  DEFAULT_SIGNAL_OPTIONS,
  detectAbsorption,
  detectDivergence,
  detectExhaustion,
  detectHvn,
  detectImbalanceStacks,
  detectUnfinishedAuction,
} from './signals'
import type { FootprintBar } from './types'

const TICK = 0.01
const T0 = 1_700_000_000

function bar(i: number, levels: Array<[price: number, bid: number, ask: number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  const high = Math.max(...prices)
  const low = Math.min(...prices)
  return {
    time: T0 + i * 60,
    open: oc ? oc[0] : prices[0],
    high,
    low,
    close: oc ? oc[1] : prices[prices.length - 1],
    levels: lv,
    totalVolume: bidVolume + askVolume,
    delta: askVolume - bidVolume,
    bidVolume,
    askVolume,
    pocPrice: poc.price,
    pocVolume: poc.bidVolume + poc.askVolume,
  }
}

/** 平淡 bar：3 档各 10/10，POC 在 base+0.01 */
function calm(i: number, base = 100): FootprintBar {
  return bar(i, [
    [base + 0.02, 10, 10],
    [base + 0.01, 12, 12],
    [base, 10, 10],
  ])
}

describe('computeCvd（PRD cvd-indicator.md §2.3 示例）', () => {
  it('delta +100 −50 +200 0 +300 0 +100 → CVD 100 50 250 250 550 550 650，从第 3 根起 reliable', () => {
    const deltas = [100, -50, 200, 0, 300, 0, 100]
    const bars = deltas.map((d, i) => ({ ...calm(i), delta: d }))
    const out = computeCvd(bars, 2)
    expect(out.map((p) => p.cvd)).toEqual([100, 50, 250, 250, 550, 550, 650])
    expect(out.map((p) => p.reliable)).toEqual([false, false, true, true, true, true, true])
  })

  it('reliableMin=3 时要多等一根', () => {
    const bars = [100, -50, 200, 10, 0].map((d, i) => ({ ...calm(i), delta: d }))
    expect(computeCvd(bars, 3).map((p) => p.reliable)).toEqual([false, false, false, true, true])
  })
})

describe('ATR', () => {
  it('恒定区间 bar 的 ATR 等于 high−low', () => {
    const bars = Array.from({ length: 20 }, (_, i) => calm(i))
    const atr = computeAtr(bars, 14)
    expect(atr[19]).toBeCloseTo(0.02, 6)
  })
})

describe('ABS 吸收', () => {
  it('量 > 2× avg(20) 且实体 < 0.3 ATR → 触发，锚定 |ask−bid| 最大档，strength 随比值上升', () => {
    const bars = Array.from({ length: 21 }, (_, i) => calm(i))
    // 第 21 根：总量 ≈ 64×3 = 192 > 2×64；open=close 实体 0；100.01 档 ask 远大于 bid
    bars.push(bar(21, [
      [100.02, 30, 30],
      [100.01, 10, 100],
      [100.0, 30, 30],
    ], [100.01, 100.01]))
    const out = detectAbsorption(bars, DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0].barIdx).toBe(21)
    expect(out[0].price).toBe(100.01)
    expect(out[0].strength).toBeGreaterThan(0.5)
  })

  it('大实体（> 0.3 ATR）不算吸收', () => {
    const bars = Array.from({ length: 21 }, (_, i) => calm(i))
    bars.push(bar(21, [
      [100.05, 60, 60],
      [100.0, 60, 60],
    ], [100.0, 100.05]))
    expect(detectAbsorption(bars, DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })
})

describe('IMB 失衡堆叠', () => {
  it('对角线连续 3 档 ask ≥ 3× 下一档 bid → 一条 buy IMB，价格带 = 三档范围', () => {
    const b = bar(0, [
      [100.04, 1, 1],
      [100.03, 1, 90],
      [100.02, 1, 90],
      [100.01, 1, 90],
      [100.0, 1, 1],
    ])
    const dots = computeImbalanceDots([b], { method: 'diagonal', ratio: 3, stackedMinCount: 3, maxAge: 10 })
    const out = detectImbalanceStacks([b], dots, DEFAULT_SIGNAL_OPTIONS, TICK)
    expect(out).toHaveLength(1)
    expect(out[0].side).toBe('buy')
    expect(out[0].priceLo).toBeCloseTo(100.01, 6)
    expect(out[0].priceHi).toBeCloseTo(100.03, 6)
    expect(out[0].strength).toBeCloseTo(0.6, 6)
  })
})

describe('DIV 背离', () => {
  it('价格创 20 根新高但 CVD 未创新高 → 看跌 DIV；新低且 CVD ≥ → 看涨 DIV', () => {
    const bars: FootprintBar[] = Array.from({ length: 21 }, (_, i) => calm(i))
    // 第 21 根：high 超过前 20 根，delta 为负（CVD 回落）
    bars.push({ ...bar(21, [[100.10, 50, 10], [100.09, 50, 10]]), delta: -80 })
    // 第 22 根：low 低于前 20 根，delta 为正（CVD 上升）
    bars.push({ ...bar(22, [[99.9, 10, 50], [99.89, 10, 50]]), delta: 80 })
    const cvd = computeCvd(bars)
    const out = detectDivergence(bars, cvd, DEFAULT_SIGNAL_OPTIONS)
    expect(out.map((s) => `${s.barIdx}:${s.side}`)).toEqual(['21:bear', '22:bull'])
  })
})

describe('EXH 衰竭', () => {
  it('上影线量 > 2× 实体量且收阴 → 看跌 EXH 锚定 high；退化 bar（实体量 0）不判', () => {
    const b = bar(0, [
      [100.05, 40, 40], // 上影线
      [100.04, 40, 40], // 上影线
      [100.02, 5, 5], // 实体 [100.01, 100.02]
      [100.01, 5, 5],
    ], [100.02, 100.01])
    const out = detectExhaustion([b], DEFAULT_SIGNAL_OPTIONS)
    expect(out).toHaveLength(1)
    expect(out[0].side).toBe('bear')
    expect(out[0].price).toBe(100.05)
    expect(out[0].priceLo).toBe(100.02)
    // 实体量为 0：open=close 落在没有档位的价位
    const degenerate = bar(1, [[100.05, 40, 40], [100.0, 40, 40]], [100.03, 100.02])
    expect(detectExhaustion([degenerate], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })
})

describe('UA 未完成拍卖', () => {
  it('high 档双边量都 ≥ 25% 最大档量且后续未突破 → sell 侧 UA；被突破后消失', () => {
    const b0 = bar(0, [
      [100.03, 30, 30],
      [100.02, 40, 40],
      [100.01, 40, 40],
      [100.0, 1, 1], // low 档单边量太小，不触发 buy 侧
    ])
    const out1 = detectUnfinishedAuction([b0, calm(1, 99.95)], DEFAULT_SIGNAL_OPTIONS)
    expect(out1.map((s) => s.side)).toEqual(['sell'])
    expect(out1[0].price).toBe(100.03)
    const broken = bar(1, [[100.06, 10, 10], [100.05, 10, 10]])
    expect(detectUnfinishedAuction([b0, broken], DEFAULT_SIGNAL_OPTIONS)).toHaveLength(0)
  })
})

describe('HVN 高量节点', () => {
  it('连续 3 根 POC 落在 5 tick 内 → 一条 HVN 区间；POC 漂出去后另起一段', () => {
    const bars = [calm(0, 100), calm(1, 100.01), calm(2, 100.02), calm(3, 100.5), calm(4, 100.5), calm(5, 100.51)]
    const out = detectHvn(bars, DEFAULT_SIGNAL_OPTIONS, TICK)
    expect(out).toHaveLength(2)
    expect([out[0].barIdx, out[0].endBarIdx]).toEqual([0, 2])
    expect(out[0].priceLo).toBeCloseTo(100.01, 6)
    expect(out[0].priceHi).toBeCloseTo(100.03, 6)
    expect([out[1].barIdx, out[1].endBarIdx]).toEqual([3, 5])
  })

  it('不足 3 根不触发', () => {
    expect(detectHvn([calm(0), calm(1)], DEFAULT_SIGNAL_OPTIONS, TICK)).toHaveLength(0)
  })
})

describe('computeSignals', () => {
  it('汇总后按 barIdx 升序', () => {
    const bars = [calm(0, 100), calm(1, 100.01), calm(2, 100.02), calm(3, 100.5), calm(4, 100.5), calm(5, 100.51)]
    const all = computeSignals(bars, computeCvd(bars), [], TICK)
    for (let i = 1; i < all.length; i++) expect(all[i].barIdx).toBeGreaterThanOrEqual(all[i - 1].barIdx)
    expect(all.some((s) => s.kind === 'HVN')).toBe(true)
  })
})
