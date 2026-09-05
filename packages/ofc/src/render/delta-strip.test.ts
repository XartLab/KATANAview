// render/delta-strip.test.ts —— Delta strip 纯几何（CERE-333）：ATAS delta candles 归零、bars / candles 定标、
// 累计线共用零线 + ±cumMax 定标 + reset 断点。不碰 canvas；绘制调用差异见 engine.delta.test.ts。

import { describe, expect, it } from 'vitest'
import { computeCvd } from '../cvd'
import type { FootprintBar } from '../types'
import { DELTA_STRIP_STYLES, DELTA_STRIP_ZERO_LINE, deltaStripCandles, layoutDeltaStrip } from './delta-strip'

const T0 = 1_700_000_000

function bar(time: number, levels: Array<[price: number, bid: number, ask: number]>, oc?: [number, number]): FootprintBar {
  const lv = levels.map(([price, bidVolume, askVolume]) => ({ price, bidVolume, askVolume }))
  const prices = lv.map((l) => l.price)
  let poc = lv[0]
  for (const l of lv) if (l.bidVolume + l.askVolume > poc.bidVolume + poc.askVolume) poc = l
  const bidVolume = lv.reduce((s, l) => s + l.bidVolume, 0)
  const askVolume = lv.reduce((s, l) => s + l.askVolume, 0)
  return {
    time,
    open: oc ? oc[0] : prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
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

/** 四根 bar，delta 依次 +4 / −9 / +2 / −9（同 engine.cvd.test.ts） */
function fourBars(): FootprintBar[] {
  return [
    bar(T0, [[100.02, 4, 6], [100.01, 12, 18], [100.0, 7, 3]], [100.02, 100.0]),
    bar(T0 + 60, [[100.04, 2, 9], [100.03, 5, 5], [100.02, 20, 4], [100.01, 3, 3]], [100.01, 100.04]),
    bar(T0 + 120, [[100.05, 8, 1], [100.04, 6, 6], [100.03, 2, 11]], [100.05, 100.03]),
    bar(T0 + 180, [[100.03, 1, 1], [100.02, 15, 2], [100.01, 9, 9], [100.0, 0, 4]], [100.03, 100.0]),
  ]
}

const BAR_W = 80
const xAt = (i: number) => 10 + i * BAR_W
const INNER = { innerTop: 426, innerH: 50 } // 72px 面板：18 标签行 + 4 底边距
const base = { vis: fourBars(), startIdx: 0, barW: BAR_W, xAt, hoverIdx: -1, ...INNER }

describe('deltaStripCandles（ATAS delta candles，每根从 0 起）', () => {
  it('open 恒 0、close = bar.delta、high/low 为 bar 内逐档路径极值（阳 bar 低→高、阴 bar 高→低）', () => {
    const c = deltaStripCandles(fourBars())
    // bar0 阴：100.02 +2 → 100.01 +6 → 100.0 −4：路径 2, 8, 4
    expect(c[0]).toEqual({ high: 8, low: 0, close: 4 })
    // bar1 阳：100.01 0 → 100.02 −16 → 100.03 0 → 100.04 +7：路径 0, −16, −16, −9
    expect(c[1]).toEqual({ high: 0, low: -16, close: -9 })
    // bar2 阴：100.05 −7 → 100.04 0 → 100.03 +9：路径 −7, −7, 2
    expect(c[2]).toEqual({ high: 2, low: -7, close: 2 })
    // bar3 阴：100.03 0 → 100.02 −13 → 100.01 0 → 100.0 +4：路径 0, −13, −13, −9
    expect(c[3]).toEqual({ high: 0, low: -13, close: -9 })
    for (let i = 0; i < c.length; i++) {
      expect(c[i].close).toBe(fourBars()[i].delta)
      expect(c[i].high).toBeGreaterThanOrEqual(Math.max(0, c[i].close))
      expect(c[i].low).toBeLessThanOrEqual(Math.min(0, c[i].close))
    }
  })

  it('与前面 bar 的累计无关：单独算第 2 根 = 序列里的第 2 根', () => {
    const bars = fourBars()
    expect(deltaStripCandles(bars)[1]).toEqual(deltaStripCandles([bars[1]])[0])
  })

  it('空输入 → 空数组', () => {
    expect(deltaStripCandles([])).toEqual([])
  })
})

describe('layoutDeltaStrip · bars（默认）', () => {
  it('零线居中；柱高 ∝ |delta| / 可见最大 |delta|，正向上买、负向下卖；宽 barW − 1', () => {
    const g = layoutDeltaStrip({ ...base, style: 'bars' })
    expect(g.style).toBe('bars')
    expect(g.maxAbs).toBe(9)
    expect(g.y0).toBe(451)
    expect(g.candles).toHaveLength(0)
    expect(g.cum).toHaveLength(0)
    expect(g.bars.map((b) => b.up)).toEqual([true, false, true, false])
    const amp = 23 // half 25 − 2
    expect(g.bars[1].h).toBeCloseTo(amp, 9) // |−9| = maxAbs → 满幅
    expect(g.bars[0].h).toBeCloseTo((4 / 9) * amp, 9)
    expect(g.bars[0].y).toBeCloseTo(451 - (4 / 9) * amp, 9) // 正：从零线向上
    expect(g.bars[1].y).toBe(451) // 负：从零线向下
    expect(g.bars[0].x).toBe(xAt(0) + 0.5)
    expect(g.bars[0].w).toBe(BAR_W - 1)
  })

  it('delta = 0 的 bar 不出柱；全零 → maxAbs 0、无柱', () => {
    const vis = fourBars()
    vis[2] = { ...vis[2], delta: 0 }
    const g = layoutDeltaStrip({ ...base, vis, style: 'bars' })
    expect(g.bars.map((b) => b.i)).toEqual([0, 1, 3])
    const zero = layoutDeltaStrip({ ...base, vis: vis.map((b) => ({ ...b, delta: 0 })), style: 'bars' })
    expect(zero.maxAbs).toBe(0)
    expect(zero.bars).toHaveLength(0)
  })

  it('hoverIdx 只给那一根打 hover', () => {
    const g = layoutDeltaStrip({ ...base, style: 'bars', hoverIdx: 2 })
    expect(g.bars.map((b) => b.hover)).toEqual([false, false, true, false])
  })

  it('startIdx 偏移：vis[i] 对应全局 startIdx + i 的 candles / cum', () => {
    const bars = fourBars()
    const g = layoutDeltaStrip({ ...base, vis: bars.slice(2), startIdx: 2, style: 'candles', candles: deltaStripCandles(bars), cum: computeCvd(bars) })
    expect(g.candles.map((c) => c.i)).toEqual([0, 1])
    expect(g.candles[0].side).toBe('up') // bar2 close +2
    expect(g.cum.map((p) => p.cvd)).toEqual([-3, -12])
  })
})

describe('layoutDeltaStrip · candles', () => {
  it('定标取 max(|high|, |low|)；实体从零线到 close；影线 high..low；side 随 close 符号', () => {
    const bars = fourBars()
    const g = layoutDeltaStrip({ ...base, style: 'candles', candles: deltaStripCandles(bars) })
    expect(g.style).toBe('candles')
    expect(g.maxAbs).toBe(16)
    expect(g.bars).toHaveLength(0)
    expect(g.candles).toHaveLength(4)
    expect(g.candles.map((c) => c.side)).toEqual(['up', 'down', 'up', 'down'])
    const amp = 23
    const yv = (v: number) => 451 - (v / 16) * amp
    const c0 = g.candles[0] // {8, 0, 4}
    expect(c0.yHigh).toBeCloseTo(yv(8), 9)
    expect(c0.yLow).toBeCloseTo(yv(0), 9)
    expect(c0.yBodyTop).toBeCloseTo(yv(4), 9)
    expect(c0.bodyH).toBeCloseTo(451 - yv(4), 9)
    const c1 = g.candles[1] // {0, −16, −9}
    expect(c1.yLow).toBeCloseTo(451 + amp, 9)
    expect(c1.yBodyTop).toBe(451)
    expect(c1.bodyH).toBeCloseTo(yv(-9) - 451, 9)
    expect(c0.w).toBe(BAR_W - 2)
    expect(c0.x).toBe(xAt(0) + 1)
    expect(c0.cx).toBe(Math.round(xAt(0) + BAR_W / 2) + 0.5)
  })

  it('close = 0 的蜡烛 side=flat，实体至少 1px', () => {
    const g = layoutDeltaStrip({ ...base, style: 'candles', candles: [{ high: 5, low: -5, close: 0 }, { high: 0, low: 0, close: 0 }, { high: 1, low: 0, close: 1 }, { high: 0, low: -1, close: -1 }] })
    expect(g.candles[0].side).toBe('flat')
    expect(g.candles[0].bodyH).toBe(1)
  })

  it('style=candles 但没给 candles → 退回 bars', () => {
    const g = layoutDeltaStrip({ ...base, style: 'candles', candles: null })
    expect(g.style).toBe('bars')
    expect(g.bars).toHaveLength(4)
  })
})

describe('layoutDeltaStrip · 累计线', () => {
  it('共用零线、±可见最大 |cum| 定标；折点在 bar 中心；颜色依据 delta、reset 标志透传', () => {
    const bars = fourBars()
    const cum = computeCvd(bars) // 4, −5, −3, −12
    const g = layoutDeltaStrip({ ...base, style: 'bars', cum })
    expect(g.cumMax).toBe(12)
    expect(g.cum.map((p) => p.cvd)).toEqual([4, -5, -3, -12])
    expect(g.cum.map((p) => p.delta)).toEqual([4, -9, 2, -9])
    expect(g.cum.every((p) => !p.reset)).toBe(true)
    const amp = 23
    expect(g.cum[0].y).toBeCloseTo(451 - (4 / 12) * amp, 9)
    expect(g.cum[3].y).toBeCloseTo(451 + amp, 9)
    expect(g.cum[0].x).toBe(xAt(0) + BAR_W / 2)
    // 柱的定标（±9）与累计线的定标（±12）各自独立
    expect(g.maxAbs).toBe(9)
  })

  it('session 重置：隔夜 bar 处 reset=true 且从 0 重新累计（cum = 该 bar 的 delta）', () => {
    const bars = fourBars().map((b, i) => (i >= 2 ? { ...b, time: b.time + 86400 } : b))
    const cum = computeCvd(bars, { reset: 'session' })
    const g = layoutDeltaStrip({ ...base, vis: bars, style: 'bars', cum })
    expect(g.cum.map((p) => p.reset)).toEqual([false, false, true, false])
    expect(g.cum[2].cvd).toBe(bars[2].delta) // +2：新段从 0 起
    expect(g.cum.map((p) => p.cvd)).toEqual([4, -5, 2, -7])
    // daily 同理（第 3 根跨 UTC 日界）
    const daily = computeCvd(bars, { reset: 'daily' })
    expect(daily[2].reset).toBe(true)
    expect(daily[2].cvd).toBe(bars[2].delta)
    // never：不断
    expect(computeCvd(bars, { reset: 'never' }).every((p) => !p.reset)).toBe(true)
  })

  it('全零累计 → cumMax 0，折点全部落在零线', () => {
    const vis = fourBars().map((b) => ({ ...b, delta: 0 }))
    const g = layoutDeltaStrip({ ...base, vis, style: 'bars', cum: computeCvd(vis) })
    expect(g.cumMax).toBe(0)
    expect(g.cum.every((p) => p.y === 451)).toBe(true)
  })

  it('不传 cum → 不出折点', () => {
    expect(layoutDeltaStrip({ ...base, style: 'bars', cum: null }).cum).toHaveLength(0)
  })
})

describe('常量', () => {
  it('两种画法；零线 #262635', () => {
    expect([...DELTA_STRIP_STYLES]).toEqual(['bars', 'candles'])
    expect(DELTA_STRIP_ZERO_LINE).toBe('#262635')
  })
})
