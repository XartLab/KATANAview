// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { divergences, lineCross, priceMaCross } from './crosses'
import { resolveInputs, studyDef } from './registry'
import type { StudyInputs } from './types'

// 交叉与背离（#675）：构造已知会交叉、会背离的序列，断言标记落在哪一根。

const closeBar = (close: number, low = close, high = close): Bar => ({
  time: 0,
  open: close,
  high,
  low,
  close,
  volume: 1,
})

const shapes = (id: string, bars: Bar[], inputs: StudyInputs = {}) => {
  const def = studyDef(id)!
  return def.compute(bars, resolveInputs(def, inputs), { tick: 0.5, visible: null }).marks?.shapes ?? []
}

describe('价格穿均线（MovingAvg Cross）', () => {
  const prices = [1, 1, 1, 3, 3, 0, 0, 0]
  const ma = prices.map(() => 2)

  it('确认 1 根：穿上去那一根做多、穿下来那一根做空，同一侧不重复', () => {
    expect(priceMaCross(prices, ma, 1)).toEqual([
      { index: 0, up: false },
      { index: 3, up: true },
      { index: 5, up: false },
    ])
  })

  it('确认 2 根：在同一侧待满 2 根的那一根才出', () => {
    expect(priceMaCross(prices, ma, 2)).toEqual([
      { index: 1, up: false },
      { index: 4, up: true },
      { index: 6, up: false },
    ])
  })

  it('均线还没有值的根不算，计数从有值起', () => {
    expect(priceMaCross([5, 5, 5], [null, 2, 2], 2)).toEqual([{ index: 2, up: true }])
  })

  it('接进注册表：长度 3 的 SMA，价格上穿那一根下方画向上箭头', () => {
    const bars = [10, 10, 10, 10, 13, 13, 7].map((close) => closeBar(close))
    // SMA(3)：第 4 根 (10+10+13)/3 = 11 < 13 上穿；第 6 根 (13+13+7)/3 = 11 > 7 下穿。
    expect(shapes('ma-price-cross', bars, { length: 3 })).toEqual([
      { index: 4, position: 'below', shape: 'arrow-up', color: '#5bd36b' },
      { index: 6, position: 'above', shape: 'arrow-down', color: '#ff5a5a' },
    ])
  })
})

describe('双均线交叉（MovingAvg2Line Cross）', () => {
  it('快线上穿（前一根 ≤、这一根 >）做多，下穿（前一根 ≥、这一根 <）做空', () => {
    expect(lineCross([1, 2, 3, 2, 1], [2, 2, 2, 2, 2])).toEqual([
      { index: 2, up: true },
      { index: 4, up: false },
    ])
  })

  it('接进注册表：快 1 慢 3，金叉那一根下方向上箭头，死叉那一根上方向下箭头', () => {
    const bars = [10, 10, 10, 13, 13, 13, 7].map((close) => closeBar(close))
    // 快线就是收盘价；慢线 SMA(3) 从第 2 根起：10、11、12、13、11。第 3 根 13 > 11 上穿，第 6 根 7 < 11 下穿。
    expect(shapes('ma2-cross', bars, { fast: 1, slow: 3 })).toEqual([
      { index: 3, position: 'below', shape: 'arrow-up', color: '#5bd36b' },
      { index: 6, position: 'above', shape: 'arrow-down', color: '#ff5a5a' },
    ])
  })
})

describe('RSI 背离（RSI Divergence Indicator）', () => {
  // RSI 在第 3、10 根是枢轴低点（左右各 2 根），别的根是 50。
  const osc = Array.from({ length: 15 }, () => 50) as (number | null)[]
  osc[3] = 20
  osc[10] = 30
  const lows = (a: number, b: number) =>
    Array.from({ length: 15 }, (_, index) => closeBar(100, index === 3 ? a : index === 10 ? b : 100, 101))
  const options = { left: 2, right: 2, rangeLower: 1, rangeUpper: 60, regular: true, hidden: false }

  it('RSI 抬高、价格更低：后一个枢轴那一根是看涨背离', () => {
    expect(divergences(lows(10, 8), osc, options)).toEqual([{ index: 10, up: true }])
  })

  it('价格也抬高时不是常规背离；打开隐藏背离后，RSI 更低、价格抬高是隐藏看涨', () => {
    expect(divergences(lows(10, 12), osc, options)).toEqual([])
    const lower = [...osc]
    lower[10] = 15
    expect(divergences(lows(10, 12), lower, { ...options, hidden: true })).toEqual([
      { index: 10, up: true, hidden: true },
    ])
  })

  it('两个枢轴隔得不够或太远都不算（照 _inRange 的根数）', () => {
    // 第二个枢轴确认在第 12 根，上一个确认在第 5 根：12 − 1 − 5 = 6 根。
    expect(divergences(lows(10, 8), osc, { ...options, rangeLower: 7 })).toEqual([])
    expect(divergences(lows(10, 8), osc, { ...options, rangeUpper: 5 })).toEqual([])
    expect(divergences(lows(10, 8), osc, { ...options, rangeLower: 6, rangeUpper: 6 })).toEqual([
      { index: 10, up: true },
    ])
  })

  it('看跌：RSI 枢轴高点降低、价格高点更高，在高点上方画 Bear', () => {
    const high = osc.map((value) => (value === null ? null : 100 - value))
    const bars = Array.from({ length: 15 }, (_, index) =>
      closeBar(100, 99, index === 3 ? 110 : index === 10 ? 112 : 100),
    )
    expect(divergences(bars, high, options)).toEqual([{ index: 10, up: false }])
  })

  it('接进注册表：一段先跌后反弹两次、第二次跌得更深但 RSI 更高的价格，标出看涨背离', () => {
    // 第一段急跌到 70，横盘后第二段慢跌到 68：价格新低，RSI 因为跌得慢没那么低。
    const closes = [
      ...Array.from({ length: 20 }, (_, i) => 100 + (i % 2)),
      90,
      80,
      70,
      75,
      80,
      85,
      88,
      90,
      92,
      93,
      94,
      95,
      94,
      93,
      92,
      91,
      90,
      89,
      88,
      87,
      86,
      85,
      84,
      83,
      82,
      81,
      80,
      79,
      78,
      77,
      76,
      75,
      74,
      73,
      72,
      71,
      70,
      69,
      68,
      75,
      80,
      85,
      90,
      95,
      100,
    ]
    const bars = closes.map((close) => closeBar(close))
    const marks = shapes('rsi-divergence', bars)
    expect(marks).toEqual([
      { index: 58, position: 'below', shape: 'label', color: '#5bd36b', text: 'Bull', textColor: '#ffffff' },
    ])
    expect(bars[58].low).toBe(68)
    expect(bars[58].low).toBeLessThan(bars[22].low)
    // 第二个低点处的 RSI 比第一个高：这就是背离。
    const def = studyDef('rsi-divergence')!
    const rsi = def.compute(bars, resolveInputs(def, {}), { tick: 0.5, visible: null }).plots[0].values
    expect(rsi[58]!).toBeGreaterThan(rsi[22]!)
  })
})
