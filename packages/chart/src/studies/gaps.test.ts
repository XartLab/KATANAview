// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar } from '../model/types'
import { findGaps, type GapOptions } from './gaps'
import { resolveInputs, studyDef } from './registry'

const bar = (index: number, high: number, low: number): Bar => ({
  time: index * 60_000,
  open: low,
  high,
  low,
  close: high,
  volume: 1,
})

// 第 2 根低 14 高于第 1 根高 11：向上缺口 [11, 14]（高 3，前 3 根平均振幅 2）。第 4 根低 13 进到缺口里，第 5 根低 10.5 穿过去。
// 第 6 根高 9 低于第 5 根低 10.5：向下缺口 [9, 10.5]（高 1.5，前 7 根平均振幅 15 / 7 ≈ 2.14），到最后都没被碰到。
const BARS = [
  bar(0, 10, 8),
  bar(1, 11, 9),
  bar(2, 16, 14),
  bar(3, 17, 15),
  bar(4, 15.5, 13),
  bar(5, 14, 10.5),
  bar(6, 9, 8),
]

const OPTIONS: GapOptions = { minDeviation: 30, partial: false, limit: null, max: 20 }
const find = (patch: Partial<GapOptions> = {}) => findGaps(BARS, { ...OPTIONS, ...patch })

describe('缺口（照 TradingView Gaps）', () => {
  it('这一根的低点高于上一根的高点是向上缺口，高点低于上一根的低点是向下缺口；一碰就整个关掉，没碰到的画到右边', () => {
    expect(find()).toEqual([
      { from: 1, to: 4, up: true, pieces: [{ from: 1, to: 4, low: 11, high: 14 }] },
      { from: 5, to: null, up: false, pieces: [{ from: 5, to: null, low: 9, high: 10.5 }] },
    ])
  })

  it('部分回补：只关掉被碰到的那一截，剩下的接着往右，穿过去才关', () => {
    expect(find({ partial: true })[0]).toEqual({
      from: 1,
      to: 5,
      up: true,
      pieces: [
        { from: 1, to: 4, low: 11, high: 14 },
        { from: 4, to: 5, low: 11, high: 13 },
      ],
    })
  })

  it('最小偏离按最近 14 根平均振幅的百分比过滤；最多显示几个只留最近的；限制最长根数时到了就关', () => {
    // 100%：向上缺口 3 / 2 = 150% 留下，向下缺口 1.5 / 2.14 ≈ 70% 不算
    expect(find({ minDeviation: 100 }).map((gap) => gap.up)).toEqual([true])
    expect(find({ minDeviation: 200 })).toEqual([])
    expect(find({ max: 1 }).map((gap) => gap.from)).toEqual([5])
    // 最长 1 根：向上缺口到第 3 根（离起点 2 根）就关了
    expect(find({ limit: 1 }).map((gap) => gap.to)).toEqual([3, null])
  })

  it('画成底色区域：向上绿、向下红', () => {
    const def = studyDef('gaps')!
    const rects = def.compute(BARS, resolveInputs(def, {}), { tick: 0.01, visible: null }).marks!.rects!
    expect(rects).toEqual([
      { from: 1, to: 4, low: 11, high: 14, color: '#08998140' },
      { from: 5, to: null, low: 9, high: 10.5, color: '#f2364540' },
    ])
  })
})
