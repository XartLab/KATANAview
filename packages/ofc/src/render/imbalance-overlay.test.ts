// render/imbalance-overlay.test.ts —— 堆叠失衡渲染纯函数直测（CERE-344，PRD v2 footprint-panel.md §6）。
// 检测本身在 imbalance.test.ts；这里只验"画什么"：两档加浓量、失衡色取法、Max Age 起算、Only stacked 过滤、括号几何与三段线。

import { describe, expect, it } from 'vitest'
import type { ImbalanceDot, ImbalanceSide } from '../imbalance'
import { FOOTPRINT_PALETTES } from '../options'
import {
  BRACKET_ARM,
  BRACKET_GAP,
  bracketSegments,
  imbalanceMarksByBar,
  imbalanceMinBarTime,
  imbalanceSideColor,
  imbalanceTintAlpha,
  IMBALANCE_TINT_SINGLE,
  IMBALANCE_TINT_STACKED,
  layoutStackBrackets,
  type BracketGeom,
  type ImbalanceMark,
} from './imbalance-overlay'

const dot = (barTime: number, price: number, side: ImbalanceSide, isStacked: boolean, ratio = 3): ImbalanceDot => ({ barTime, price, side, ratio, isStacked })
const mark = (side: ImbalanceSide, isStacked: boolean, ratio = 3): ImbalanceMark => ({ side, ratio, isStacked })

describe('imbalanceTintAlpha / imbalanceSideColor', () => {
  it('单行 +0.15、堆叠 +0.35，钳到 1', () => {
    expect(IMBALANCE_TINT_SINGLE).toBe(0.15)
    expect(IMBALANCE_TINT_STACKED).toBe(0.35)
    expect(imbalanceTintAlpha(0.55, false)).toBeCloseTo(0.7)
    expect(imbalanceTintAlpha(0.55, true)).toBeCloseTo(0.9)
    expect(imbalanceTintAlpha(0.8, true)).toBe(1)
    expect(imbalanceTintAlpha(0.9, false)).toBe(1)
  })
  it('失衡色：自定义买/卖色优先，空串或缺省时跟随色板同侧色', () => {
    const pal = FOOTPRINT_PALETTES.default
    expect(imbalanceSideColor('buy', pal)).toBe(pal.buy)
    expect(imbalanceSideColor('sell', pal)).toBe(pal.sell)
    expect(imbalanceSideColor('buy', pal, { buy: '', sell: '' })).toBe(pal.buy)
    expect(imbalanceSideColor('buy', pal, { buy: '#123456', sell: '#abcdef' })).toBe('#123456')
    expect(imbalanceSideColor('sell', pal, { buy: '#123456', sell: '#abcdef' })).toBe('#abcdef')
    expect(imbalanceSideColor('sell', pal, { buy: '#123456' })).toBe(pal.sell)
  })
})

describe('imbalanceMinBarTime（Max Age 起算）', () => {
  const bars = [10, 20, 30, 40, 50].map((time) => ({ time }))
  it('maxAge 0 = 仅最新 bar；2 = 最新三根；≥ 根数或 Infinity = 全部；空数组 → -Infinity', () => {
    expect(imbalanceMinBarTime(bars, 0)).toBe(50)
    expect(imbalanceMinBarTime(bars, 2)).toBe(30)
    expect(imbalanceMinBarTime(bars, 100)).toBe(10)
    expect(imbalanceMinBarTime(bars, Infinity)).toBe(10)
    expect(imbalanceMinBarTime(bars, 1.6)).toBe(30) // 四舍五入
    expect(imbalanceMinBarTime([], 0)).toBe(-Infinity)
  })
})

describe('imbalanceMarksByBar', () => {
  const dots = [
    dot(10, 100.02, 'buy', false),
    dot(20, 100.03, 'buy', true),
    dot(20, 100.02, 'buy', true),
    dot(20, 100.01, 'buy', true),
    dot(20, 99.99, 'sell', false, 4),
    dot(30, 100.0, 'sell', false),
  ]
  it('按 bar.time 分组，每档一条 (side, ratio, isStacked)', () => {
    const m = imbalanceMarksByBar(dots, { onlyStacked: false, minBarTime: -Infinity })
    expect([...m.keys()]).toEqual([10, 20, 30])
    expect(m.get(20)!.size).toBe(4)
    expect(m.get(20)!.get(99.99)).toEqual({ side: 'sell', ratio: 4, isStacked: false })
    expect(m.get(20)!.get(100.03)).toEqual({ side: 'buy', ratio: 3, isStacked: true })
  })
  it('onlyStacked：单行失衡全部丢弃，只剩堆叠档；全是单行的 bar 不再出现', () => {
    const m = imbalanceMarksByBar(dots, { onlyStacked: true, minBarTime: -Infinity })
    expect([...m.keys()]).toEqual([20])
    expect([...m.get(20)!.keys()].sort()).toEqual([100.01, 100.02, 100.03])
  })
  it('minBarTime：早于起算时间的 bar 不进索引', () => {
    const m = imbalanceMarksByBar(dots, { onlyStacked: false, minBarTime: 20 })
    expect([...m.keys()]).toEqual([20, 30])
  })
})

describe('layoutStackBrackets / bracketSegments', () => {
  // 行高 24：档 100.00 顶边 y=200，每高一档减 24；chip 列 766..826
  const geom: BracketGeom = { chipX: 766, chipW: 60, rowPx: 23, cellH: 24, cellTop: (p) => 200 - Math.round((p - 100) / 0.01) * 24 }
  const colorOf = (side: ImbalanceSide) => (side === 'buy' ? '#0FBF9F' : '#F23645')

  it('买堆叠三档 → 一只 `]`：竖线在 chip 右缘 + gap，高度 = 最高档顶边..最低档底边；单行失衡不出括号', () => {
    const marks = new Map<number, ImbalanceMark>([
      [100.01, mark('buy', true)],
      [100.03, mark('buy', true)],
      [100.02, mark('buy', true)],
      [100.0, mark('buy', false)], // 单行：不参与括号
    ])
    const out = layoutStackBrackets(marks, geom, colorOf)
    expect(out).toHaveLength(1)
    expect(out[0]).toEqual({ side: 'buy', x: 766 + 60 + BRACKET_GAP, y0: 128, y1: 200 - 24 + 23, arm: BRACKET_ARM, color: '#0FBF9F' })
    expect(bracketSegments(out[0])).toEqual([
      [828, 128, 828, 199],
      [828, 128, 824, 128],
      [828, 199, 824, 199],
    ])
  })
  it('卖堆叠 → `[`：竖线在 chip 左缘 − gap，短线朝右', () => {
    const marks = new Map<number, ImbalanceMark>([
      [100.0, mark('sell', true)],
      [99.99, mark('sell', true)],
      [99.98, mark('sell', true)],
    ])
    const out = layoutStackBrackets(marks, geom, colorOf)
    expect(out).toHaveLength(1)
    expect(out[0]).toMatchObject({ side: 'sell', x: 766 - BRACKET_GAP, y0: 200, y1: 248 + 23, color: '#F23645' })
    expect(bracketSegments(out[0])).toEqual([
      [764, 200, 764, 271],
      [764, 200, 768, 200],
      [764, 271, 768, 271],
    ])
  })
  it('同侧两段被非堆叠档隔开 → 两只括号；相邻的买/卖堆叠各自成段', () => {
    const marks = new Map<number, ImbalanceMark>([
      [100.05, mark('buy', true)],
      [100.04, mark('buy', true)],
      [100.03, mark('buy', true)],
      // 100.02 无失衡
      [100.01, mark('buy', true)],
      [100.0, mark('buy', true)],
      [99.99, mark('buy', true)],
      [99.98, mark('sell', true)],
      [99.97, mark('sell', true)],
      [99.96, mark('sell', true)],
    ])
    const out = layoutStackBrackets(marks, geom, colorOf)
    expect(out.map((b) => [b.side, b.y0, b.y1])).toEqual([
      ['buy', 200 - 120, 200 - 72 + 23],
      ['buy', 200 - 24, 200 + 24 + 23],
      ['sell', 200 + 48, 200 + 96 + 23],
    ])
  })
  it('没有堆叠档 → 空', () => {
    expect(layoutStackBrackets(new Map([[100, mark('buy', false)]]), geom, colorOf)).toEqual([])
    expect(layoutStackBrackets(new Map(), geom, colorOf)).toEqual([])
  })
})
