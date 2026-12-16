// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  clip,
  clockOfMinute,
  layoutLabels,
  lineColor,
  linesOf,
  pickLabels,
  polylinePoints,
  pointAt,
  segmentsOf,
  sortRank,
  type LinePoint,
} from './board-rotation-model'

const at = (hhmm: string) => Date.parse(`2026-10-22T${hhmm}:00+08:00`)
const point = (m: number, change: number | null = 0.01): LinePoint => ({
  m,
  time: 0,
  clock: '',
  change,
  flow: null,
  rank: null,
})

describe('板块盘中轮动件的计算', () => {
  it('长表拆成线：分组、pinned、按时刻排、交易分钟', () => {
    const lines = linesOf([
      { code: 'a', name: '甲', group: 'top', time: at('09:31'), changePercent: 0.02, pinned: true },
      { code: 'a', name: '甲', group: 'top', time: at('09:30'), changePercent: 0.01, pinned: true },
      { code: 'b', name: '乙', group: 'pinned', time: at('13:00'), changePercent: -0.01, pinned: false },
    ])
    expect(lines.map((line) => [line.code, line.group, line.pinned, line.points.map((p) => p.m)])).toEqual([
      ['a', 'top', true, [0, 1]],
      ['b', 'pinned', false, [120]],
    ])
  })

  it('断开：隔 3 个交易分钟以上分段，午休不算断，取不到的值也断', () => {
    const segments = segmentsOf(
      [point(0), point(1), point(3), point(7), point(8, null), point(9), point(120)],
      'change',
    )
    expect(segments.map((segment) => segment.map((p) => p.m))).toEqual([[0, 1, 3], [7], [9], [120]])
    // 11:30 与 13:00 是同一个交易分钟，不断。
    expect(segmentsOf([point(119), point(120), point(120), point(121)], 'change')).toHaveLength(1)
  })

  it('游标读数：那一分钟或之前最近的一点，断开的地方没有', () => {
    const line = {
      code: 'a',
      name: '甲',
      group: 'top' as const,
      pinned: false,
      points: [point(0), point(1), point(10)],
    }
    expect(pointAt(line, 2)?.m).toBe(1)
    expect(pointAt(line, 5)).toBeNull()
    expect(pointAt(line, 10)?.m).toBe(10)
  })

  it('线色：流入组涨色、流出组跌色，组内第一名实色、最后一名混到 35%，点名的琥珀色', () => {
    expect(lineColor('top', 0, 10)).toBe('var(--pnl-up)')
    expect(lineColor('top', 9, 10)).toBe('color-mix(in oklch, var(--pnl-up) 35%, var(--ink-300))')
    expect(lineColor('bottom', 0, 10)).toBe('var(--pnl-down)')
    expect(lineColor('pinned', 0, 1)).toBe('var(--signal-amber)')
  })

  it('标签防重叠：推开到至少隔 gap、收回边界；放不下按优先级丢', () => {
    const { placed, hidden } = layoutLabels(
      [
        { key: 'a', y: 50, priority: 3 },
        { key: 'b', y: 51, priority: 2 },
        { key: 'c', y: 52, priority: 1 },
      ],
      { gap: 10, top: 0, bottom: 100 },
    )
    expect(hidden).toEqual([])
    const ys = placed.map((label) => label.y)
    for (let i = 1; i < ys.length; i += 1) expect(ys[i]! - ys[i - 1]!).toBeGreaterThanOrEqual(10)
    // 挤到底边：收回边界里。
    const bottom = layoutLabels(
      [
        { key: 'a', y: 99, priority: 1 },
        { key: 'b', y: 100, priority: 1 },
      ],
      { gap: 10, top: 0, bottom: 100 },
    )
    expect(bottom.placed.map((label) => label.y)).toEqual([90, 100])
    // 高 20、gap 10：最多放 3 个，优先级最低的丢掉。
    const crowded = layoutLabels(
      ['a', 'b', 'c', 'd'].map((key, i) => ({ key, y: 10, priority: 4 - i })),
      { gap: 10, top: 0, bottom: 20 },
    )
    expect(crowded.hidden).toEqual(['d'])
    expect(crowded.placed.map((label) => label.y)).toEqual([0, 10, 20])
  })

  it('名字截短按字宽，超长加省略号', () => {
    expect(clip('超长名称模拟板块：人工智能', 6)).toBe('超长名称模拟…')
    expect(clip('CPO', 6)).toBe('CPO')
  })

  it('榜单排序：从大到小，取不到的排最后，同值按名次', () => {
    const rows = [
      { code: 'a', rank: 1, activity: null },
      { code: 'b', rank: 3, activity: 5 },
      { code: 'c', rank: 2, activity: 5 },
      { code: 'd', rank: 4, activity: 9 },
    ]
    expect(sortRank(rows, 'activity').map((row) => row.code)).toEqual(['d', 'c', 'b', 'a'])
  })

  it('交易分钟写成钟点：下午从 13:00 接着', () => {
    expect([0, 60, 120, 121, 240].map(clockOfMinute)).toEqual(['09:30', '10:30', '11:30', '13:01', '15:00'])
  })

  it('线是直线段：一分钟一个点，没有样条指令（C、Q、S、T）也没有插出来的中间点', () => {
    const segment = [point(0, 0.01), point(1, 0.03), point(2, -0.02)]
    const text = polylinePoints(
      segment,
      'change',
      (m) => m * 10,
      (v) => 100 - v * 1000,
    )
    expect(text).toBe('0,90 10,70 20,120')
    expect(text).not.toMatch(/[A-Za-z]/)
    expect(text.split(' ')).toHaveLength(segment.length)
  })

  it('右端标签：每组前 5（按离 0 远近）加悬停 / 选中的，其余按组数个数', () => {
    const items = [
      ...Array.from({ length: 8 }, (_, i) => ({ key: `t${i}`, group: 'top' as const, value: 10 - i, keep: false })),
      ...Array.from({ length: 6 }, (_, i) => ({
        key: `b${i}`,
        group: 'bottom' as const,
        value: -6 + i,
        keep: i === 5,
      })),
    ]
    const { shown, more } = pickLabels(items)
    expect(shown.map((item) => item.key)).toEqual(['t0', 't1', 't2', 't3', 't4', 'b0', 'b1', 'b2', 'b3', 'b4', 'b5'])
    expect(more).toEqual({ top: 3 })
  })
})
