// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { autoFibExtension, autoFibRetracement, autoKeyLevels, fibPivots, visibleAveragePrice } from './auto-levels'
import { resolveInputs, studyDef } from './registry'

// 自动画线类（#677）：固定的折线行情上，找到的枢轴与各层级价位。

/** 收盘价沿折线走：points 是 [根序号, 价]，之间线性插值；高低各离收盘 0.5。 */
function zigzagBars(points: [number, number][]): Bar[] {
  const bars: Bar[] = []
  for (let k = 0; k + 1 < points.length; k++) {
    const [i0, p0] = points[k]
    const [i1, p1] = points[k + 1]
    for (let i = i0; i < i1 || (k + 2 === points.length && i === i1); i++) {
      const close = p0 + ((p1 - p0) * (i - i0)) / (i1 - i0)
      bars.push({ time: i * 60_000, open: close, high: close + 0.5, low: close - 0.5, close, volume: 1 })
    }
  }
  return bars
}

// 100 → 140（第 20 根）→ 110（第 40 根）→ 150（第 60 根）→ 130（第 80 根）
const BARS = zigzagBars([
  [0, 100],
  [20, 140],
  [40, 110],
  [60, 150],
  [80, 130],
])

const inputs = (id: string, given = {}) => resolveInputs(studyDef(id)!, given)

describe('枢轴', () => {
  it('折线的转折点就是枢轴，高点取最高价、低点取最低价', () => {
    const pivots = fibPivots(BARS, 10, 3)
    expect(pivots.map((p) => [p.end.barIndex, p.end.price, p.isHigh])).toEqual([
      [20, 140.5, true],
      [40, 109.5, false],
      [60, 150.5, true],
    ])
  })
})

describe('自动斐波那契回撤', () => {
  it('在最后一段（109.5 → 150.5）上画层级：0 在最后一个枢轴，1 在上一个，线从这一段的起点往右', () => {
    const { marks } = autoFibRetracement(BARS, inputs('auto-fib-retracement'))
    expect(marks?.lines?.map((line) => [line.price, line.from, line.to])).toEqual(
      [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((level) => [150.5 - 41 * level, 40, null]),
    )
    expect(marks?.edges?.[4].text).toBe('0.618 (125.16)')
  })

  it('Reverse 把 0 和 1 对调；打开 1.618 多画一条；只写层级时不写价格', () => {
    const given = { reverse: true, 'level1.618': true, showPrices: false }
    const { marks } = autoFibRetracement(BARS, inputs('auto-fib-retracement', given))
    expect(marks?.lines?.at(0)?.price).toBe(109.5)
    expect(marks?.lines?.at(-1)?.price).toBeCloseTo(109.5 + 41 * 1.618)
    expect(marks?.edges?.map((edge) => edge.text)).toContain('1.618')
  })

  it('还没有一段走完（没有枢轴）就什么都不画', () => {
    const flat = zigzagBars([
      [0, 100],
      [5, 101],
    ])
    expect(autoFibRetracement(flat, inputs('auto-fib-retracement')).marks).toBeUndefined()
  })
})

describe('自动斐波那契扩展', () => {
  it('最后三个枢轴 140.5 → 109.5 → 150.5：从 150.5 起按 (109.5 − 140.5) × 层级量，线从第三个点往右', () => {
    const { marks } = autoFibExtension(BARS, inputs('auto-fib-extension'))
    const lines = marks?.lines ?? []
    expect(lines.map((line) => line.from)).toEqual(lines.map(() => 60))
    expect(lines.map((line) => line.price)).toEqual(
      [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1].map((level) => 150.5 - 31 * level),
    )
  })
})

describe('自动关键价位', () => {
  it('左右各 20 根确认的高低点各画一条往右的线，价格轴上标出', () => {
    const { marks } = autoKeyLevels(BARS, inputs('auto-key-levels'))
    expect(marks?.lines?.map((line) => [line.from, line.price, line.to])).toEqual([
      [20, 140.5, null],
      [40, 109.5, null],
      [60, 150.5, null],
    ])
    expect(marks?.edges?.every((edge) => edge.axis)).toBe(true)
  })

  it('最多几条：只留最近的', () => {
    const { marks } = autoKeyLevels(BARS, inputs('auto-key-levels', { maxLevels: 1 }))
    expect(marks?.lines?.map((line) => line.price)).toEqual([150.5])
  })
})

describe('可见区均价', () => {
  it('只按看得见的柱算：第 60–80 根收盘从 150 线性跌到 130，均价 140；可见范围一变就变', () => {
    const def = studyDef('visible-average-price')!
    expect(def.range).toBe('visible')
    const at = (from: number, to: number) =>
      def.compute(BARS, inputs('visible-average-price'), { tick: 0, visible: { from, to } }).marks?.lines?.[0]
    expect(at(60, 80)).toEqual({ from: 60, to: null, price: 140, color: expect.any(String), width: 2 })
    expect(at(0, 20)).toMatchObject({ from: 0, to: 20, price: 120 })
  })

  it('没有可见范围就不画', () => {
    expect(visibleAveragePrice(BARS, inputs('visible-average-price'), null).marks).toBeUndefined()
  })
})
