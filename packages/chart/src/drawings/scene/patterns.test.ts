// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { Drawing, DrawingStyle } from '../types'
import type { Pt } from '../shared'
import {
  sceneAbcdPattern,
  sceneHeadAndShoulders,
  sceneThreeDrives,
  sceneTrianglePattern,
  sceneXabcdPattern,
} from './patterns'
import type { SceneItem } from './types'

// 谐波与形态（#685）：给定各点价格时，图上写出的各段比值（TradingView 的写法：价格算 |后段 ÷ 前段|，
// ABCD、XABCD、Cypher 保留 3 位，三驱 2 位），以及头肩、三角写的点名。

const style = { color: '#2962ff', width: 2, lineStyle: 'solid', fontSize: 12 } as DrawingStyle
const drawing = (kind: Drawing['kind'], prices: number[]) =>
  ({ id: 'p', kind, points: prices.map((price, i) => ({ time: i, price })), style }) as unknown as Drawing
// 屏幕点：x 每点隔 50，y 取价格的相反数（价高在上）
const screen = (prices: number[]): Pt[] => prices.map((price, i) => ({ x: i * 50, y: -price }))

/** 场景里写的字（标签都在 group 里）。 */
const texts = (items: SceneItem[]): string[] =>
  items.flatMap((item) =>
    item.t === 'text' ? [item.text] : item.t === 'group' ? texts(item.items as SceneItem[]) : [],
  )

describe('XABCD 与 Cypher 的比值', () => {
  // X 100 → A 200 → B 138.2 → C 170 → D 121.4
  const prices = [100, 200, 138.2, 170, 121.4]

  it('XABCD：AB/XA、BC/AB、CD/BC、AD/XA', () => {
    const out = texts(sceneXabcdPattern(drawing('xabcd-pattern', prices), screen(prices), false, style))
    // XB 腿 |B−A| / |A−X| = 61.8 / 100；AC 腿 31.8 / 61.8；BD 腿 48.6 / 31.8；XD 腿 |D−A| / |A−X| = 78.6 / 100
    expect(out.slice(0, 4)).toEqual(['0.618', '0.515', '1.528', '0.786'])
    expect(out.slice(4)).toEqual(['X', 'A', 'B', 'C', 'D'])
  })

  it('Cypher：AC 腿按 X 量 C，XD 腿按 X→C 量 D', () => {
    const out = texts(sceneXabcdPattern(drawing('cypher-pattern', prices), screen(prices), false, style))
    // XB 腿同上 0.618；AC 腿 |C−X| / |X−A| = 70 / 100；BD 腿 1.528；XD 腿 |D−C| / |C−X| = 48.6 / 70
    expect(out.slice(0, 4)).toEqual(['0.618', '0.7', '1.528', '0.694'])
  })

  it('点没落全时只写已有的腿', () => {
    const three = prices.slice(0, 3)
    expect(texts(sceneXabcdPattern(drawing('xabcd-pattern', three), screen(three), false, style))).toEqual([
      '0.618',
      'X',
      'A',
      'B',
    ])
  })
})

describe('ABCD 与三驱的比值', () => {
  it('ABCD：BC/AB、CD/BC，3 位', () => {
    const prices = [100, 200, 138.2, 238.2]
    expect(texts(sceneAbcdPattern(drawing('abcd-pattern', prices), screen(prices), false, style))).toEqual([
      '0.618',
      '1.618',
      'A',
      'B',
      'C',
      'D',
    ])
  })

  it('三驱：第 2→4、4→6 点的回撤，2 位，不写点名', () => {
    const prices = [100, 150, 130, 180, 160, 210, 190]
    // |p3−p2| / |p2−p1| = 50 / 20；|p5−p4| / |p4−p3| = 50 / 20
    expect(texts(sceneThreeDrives(drawing('three-drives-pattern', prices), screen(prices), false, style))).toEqual([
      '2.5',
      '2.5',
    ])
  })
})

describe('头肩与三角的点名', () => {
  // 这两种的标签量字宽要画布；单测里没有 DOM，照 primitives/drawings.test.ts 给一个量不了字的 document
  beforeEach(() => vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) }))
  afterEach(() => vi.unstubAllGlobals())

  it('头肩：左肩、头、右肩', () => {
    const prices = [100, 150, 120, 180, 120, 150, 100]
    expect(texts(sceneHeadAndShoulders(screen(prices), false, style))).toEqual([
      'Left Shoulder',
      'Head',
      'Right Shoulder',
    ])
  })

  it('三角：A、B、C、D', () => {
    const prices = [100, 200, 120, 180]
    expect(texts(sceneTrianglePattern(screen(prices), false, style))).toEqual(['A', 'B', 'C', 'D'])
  })
})
