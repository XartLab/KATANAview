// SPDX-License-Identifier: AGPL-3.0-only
import { factoryStyleFor, type Drawing, type DrawingKind } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { batchGroups } from './batch-groups'
import { toolbarGroups, visibleColors } from './toolbar-groups'

// 多选时编辑条的按钮（#693）：只放每个都有的，读全部的值，写时每个按自己那种工具的组写。

const drawing = (id: string, kind: DrawingKind, patch: Partial<Drawing> = {}): Drawing =>
  ({ id, kind, points: [], style: factoryStyleFor(kind), ...patch }) as unknown as Drawing

describe('batchGroups', () => {
  it('只选一个：按钮跟它自己的一样（次序、标题）', () => {
    for (const kind of ['trend-line', 'rectangle', 'fib-retracement', 'long-position', 'text'] as DrawingKind[]) {
      const d = drawing('a', kind)
      const own = toolbarGroups(d)
      const batch = batchGroups([d])
      expect(batch.colors.map((b) => [b.id, b.title])).toEqual(visibleColors(d).map((b) => [b.id, b.title]))
      expect(!!batch.width).toBe(!!own.width)
      expect(!!batch.style).toBe(!!own.style)
      expect(!!batch.fontSize).toBe(!!own.fontSize)
    }
  })

  it('趋势线加矩形：共有的线色、线宽、线型；矩形的背景、趋势线的文字色不放', () => {
    const batch = batchGroups([drawing('a', 'trend-line'), drawing('b', 'rectangle')])
    const line = visibleColors(drawing('a', 'trend-line')).map((b) => b.id)
    const rect = visibleColors(drawing('b', 'rectangle')).map((b) => b.id)
    expect(batch.colors.map((b) => b.id)).toEqual(line.filter((id) => rect.includes(id)))
    expect(batch.colors.map((b) => b.id)).toContain('line-tool-color')
    expect(batch.width).toBeDefined()
    expect(batch.style).toBeDefined()
  })

  it('一种没有线宽的（表情）混进来：线宽、线型都不放', () => {
    const batch = batchGroups([drawing('a', 'trend-line'), drawing('b', 'image')])
    expect(batch.width).toBeUndefined()
    expect(batch.style).toBeUndefined()
    expect(batch.colors).toEqual([])
  })

  it('写颜色：每个按自己的组写（趋势线写 color，斐波那契写到趋势线和全部层级）', () => {
    const trend = drawing('a', 'trend-line')
    const fib = drawing('b', 'fib-retracement')
    const batch = batchGroups([trend, fib])
    const lineColor = batch.colors.find((b) => b.id === 'line-tool-color')!
    expect(lineColor).toBeDefined()
    const nextTrend = lineColor.group.set(trend, trend.style, '#f23645')
    expect(nextTrend.color).toBe('#f23645')
    const nextFib = lineColor.group.set(fib, fib.style, '#f23645')
    const fibValues = toolbarGroups({ ...fib, style: nextFib } as Drawing)
      .colors.find((b) => b.id === 'line-tool-color')!
      .group.get({ ...fib, style: nextFib } as Drawing)
    expect(fibValues.length).toBeGreaterThan(1)
    expect(new Set(fibValues.map((c) => c.toLowerCase()))).toEqual(new Set(['#f23645']))
  })

  it('读值：全部绘图的值放在一起（不一致时调用方读作 mixed）', () => {
    const thin = drawing('a', 'trend-line', { style: { ...factoryStyleFor('trend-line'), width: 1 } })
    const thick = drawing('b', 'trend-line', { style: { ...factoryStyleFor('trend-line'), width: 4 } })
    const batch = batchGroups([thin, thick])
    expect([thin, thick].flatMap((d) => batch.width!.get(d))).toEqual([1, 4])
    const wide = batch.width!.set(thin, thin.style, 3)
    expect(wide.width).toBe(3)
  })
})
