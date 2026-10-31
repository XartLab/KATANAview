// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  axisTicks,
  flattenSpans,
  formatDuration,
  growAxis,
  labelSide,
  summarize,
  tickLabel,
  traceDomain,
} from './trace-layout'
import type { TraceSpan } from './trace-spans'

const span = (id: string, patch: Partial<TraceSpan> = {}): TraceSpan => ({
  id,
  kind: 'tool',
  name: id,
  startedAt: 1000,
  endedAt: 2000,
  status: 'done',
  ...patch,
})

describe('时间线布局', () => {
  it('时间域：有时间的 span 的并集；running 的右端到 now；没有时间的不算', () => {
    expect(traceDomain([span('a'), span('b', { startedAt: 3000, endedAt: 3500 })], 9000)).toEqual({
      start: 1000,
      end: 3500,
    })
    expect(
      traceDomain([span('a'), span('b', { startedAt: 3000, endedAt: undefined, status: 'running' })], 4200),
    ).toEqual({
      start: 1000,
      end: 4200,
    })
    expect(traceDomain([span('x', { startedAt: null })], 5)).toBeNull()
    expect(traceDomain([], 5)).toBeNull()
  })

  it('实时扩轴：起步 2 秒，装不下就乘 1.25 一档档放大，够了不动、也不缩', () => {
    expect(growAxis(0, 500)).toBe(2000)
    expect(growAxis(2000, 2001)).toBeCloseTo(2500)
    expect(growAxis(2000, 3000)).toBeCloseTo(2000 * 1.25 ** 2)
    expect(growAxis(5000, 100)).toBe(5000)
  })

  it('刻度：不超过 6 格，步长取好读的整数', () => {
    expect(axisTicks(2000)).toEqual([0, 500, 1000, 1500, 2000])
    expect(axisTicks(4800)).toEqual([0, 1000, 2000, 3000, 4000])
    expect(axisTicks(40_000)).toEqual([0, 10_000, 20_000, 30_000, 40_000])
    expect(tickLabel(0)).toBe('0s')
    expect(tickLabel(1500)).toBe('1.5s')
    expect(tickLabel(90_000)).toBe('1m30s')
    expect(tickLabel(120_000)).toBe('2m')
  })

  it('时长的写法', () => {
    expect(formatDuration(480)).toBe('480ms')
    expect(formatDuration(3600)).toBe('3.6s')
    expect(formatDuration(42_000)).toBe('42s')
    expect(formatDuration(72_000)).toBe('1m12s')
    expect(formatDuration(-5)).toBe('0ms')
  })

  it('拍平成行：按 parentId 排成树，收起的父行藏起子级，父不在列表里的当根', () => {
    const spans = [
      span('m', { kind: 'model' }),
      span('t1', { parentId: 'm' }),
      span('t2', { parentId: 'm' }),
      span('o', { parentId: 'gone' }),
    ]
    expect(
      flattenSpans(spans, new Set()).map((row) => [row.span.id, row.depth, row.hasChildren, row.fromParent]),
    ).toEqual([
      ['m', 0, true, 0],
      ['t1', 1, false, 1],
      ['t2', 1, false, 2],
      ['o', 0, false, 0],
    ])
    expect(flattenSpans(spans, new Set(['m'])).map((row) => row.span.id)).toEqual(['m', 'o'])
  })

  it('汇总：时长、模型调用数、工具调用数、错误数', () => {
    const spans = [span('m', { kind: 'model', startedAt: 0, endedAt: 500 }), span('a'), span('b', { status: 'failed' })]
    expect(summarize(spans, 9999)).toEqual({ duration: 2000, models: 1, tools: 2, errors: 1 })
    expect(summarize([], 1)).toEqual({ duration: null, models: 0, tools: 0, errors: 0 })
  })

  it('时长读数：右边放得下在右边；放不下画在条里面（靠右），不翻到左边；条也太短才翻到左边', () => {
    expect(labelSide(10, 30, 4)).toBe('right')
    // 长条顶到右边界：读数在条里面，不被读成开始时间。
    expect(labelSide(30, 95, 4)).toBe('inside')
    expect(labelSide(85, 100, 4)).toBe('left')
    // 字越多越早放不下：失败条的「847ms · 失败」。
    expect(labelSide(50, 80, 4)).toBe('right')
    expect(labelSide(20, 80, 11)).toBe('inside')
  })
})
