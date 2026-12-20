// SPDX-License-Identifier: AGPL-3.0-only AND MIT
// 照 opentrader（Copyright (c) 2026 OpenTrader contributors，MIT，全文见 THIRD_PARTY_NOTICES.md）src/window/drawings/__tests__/toolbar-groups.test.ts 改写，
// 取自 28b5ede（2026-10-22）。groupValue / sameColor 两组原样；offsetCoords 属于 pane-coords，不在这一票；
// 另加了几种 kind 给出的按钮组（OpenTrader 那份没有）。
import { factoryStyleFor, type Drawing, type DrawingKind } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { groupValue, sameColor, toolbarGroups, visibleColors } from './toolbar-groups'

describe('groupValue', () => {
  it('the common value, else mixed', () => {
    expect(groupValue([2, 2, 2])).toBe(2)
    expect(groupValue([2, 3])).toBe('mixed')
    expect(groupValue(['a'])).toBe('a')
    expect(groupValue([])).toBe('mixed')
  })

  it('custom equality', () => {
    expect(groupValue(['#2962FF', 'rgba(41, 98, 255, 1)'], sameColor)).toBe('#2962FF')
    expect(groupValue(['#2962FF', 'rgba(41, 98, 255, 0.5)'], sameColor)).toBe('mixed')
  })
})

describe('sameColor', () => {
  it('compares hex and opacity across notations and case', () => {
    expect(sameColor('#2962ff', '#2962FF')).toBe(true)
    expect(sameColor('rgb(41, 98, 255)', '#2962FF')).toBe(true)
    expect(sameColor('rgba(41, 98, 255, 0.25)', 'rgba(41,98,255,0.25)')).toBe(true)
    expect(sameColor('rgba(41, 98, 255, 0.25)', 'rgba(41, 98, 255, 0.3)')).toBe(false)
    expect(sameColor('#2962FF', '#2962FE')).toBe(false)
  })
})

const drawing = (kind: DrawingKind, patch: Partial<Drawing> = {}): Drawing =>
  ({ id: 'd1', kind, points: [], style: factoryStyleFor(kind), ...patch }) as unknown as Drawing

const ids = (d: Drawing) => visibleColors(d).map((button) => button.id)

describe('toolbarGroups', () => {
  it('趋势线：线色、文字色，线宽与线型', () => {
    const groups = toolbarGroups(drawing('trend-line'))
    expect(groups.colors.map((button) => button.id)).toEqual(['line-tool-color', 'text-color'])
    expect(groups.width).toBeDefined()
    expect(groups.style).toBeDefined()
    expect(groups.fontSize).toBeUndefined()
  })

  it('矩形：线色、背景、文字色，线宽与线型', () => {
    const groups = toolbarGroups(drawing('rectangle'))
    expect(groups.colors.map((button) => button.id)).toEqual(['line-tool-color', 'background-color', 'text-color'])
    expect(groups.style).toBeDefined()
  })

  it('文字类：文字色与背景色，加字号，没有线宽线型', () => {
    const groups = toolbarGroups(drawing('text'))
    expect(groups.colors.map((button) => button.title)).toEqual(['Text color', 'Background color'])
    expect(groups.fontSize?.get(drawing('text'))).toEqual([14])
    expect(groups.width).toBeUndefined()
    expect(groups.style).toBeUndefined()
  })

  it('高亮笔：只有线色，线宽用自己的一组', () => {
    const groups = toolbarGroups(drawing('highlighter'))
    expect(groups.colors).toHaveLength(1)
    expect(groups.width?.highlighter).toBe(true)
  })

  it('没有样式按钮的：幽灵 K 线、图片', () => {
    for (const kind of ['ghost-feed', 'image'] as const) {
      const groups = toolbarGroups(drawing(kind))
      expect(groups.colors).toEqual([])
      expect(groups.width).toBeUndefined()
    }
  })

  it('斐波那契回撤：一个颜色按钮写进趋势线与全部档位，颜色不同时读作 mixed', () => {
    const fib = drawing('fib-retracement')
    const { group } = toolbarGroups(fib).colors[0]
    const written = { ...fib, style: group.set(fib, fib.style, '#ff0000') }
    const values = group.get(written)
    expect(values.length).toBeGreaterThan(2)
    expect(groupValue(values, sameColor)).toBe('#ff0000')
    expect(groupValue(group.get(fib), sameColor)).toBe('mixed')
  })

  it('改线宽、线型、线色：写进样式字段', () => {
    const line = drawing('trend-line')
    const groups = toolbarGroups(line)
    expect(groups.width!.set(line, line.style, 4).width).toBe(4)
    expect(groups.style!.set(line, line.style, 'dashed').lineStyle).toBe('dashed')
    expect(groups.colors[0].group.set(line, line.style, '#f23645').color).toBe('#f23645')
  })

  it('带透明度的背景：写进颜色，透明度存成 100 减不透明度', () => {
    const rect = drawing('rectangle')
    const background = toolbarGroups(rect).colors.find((button) => button.id === 'background-color')!
    const style = background.group.set(rect, rect.style, 'rgba(242, 54, 69, 0.25)')
    expect(style.backgroundColor).toBe('#F23645')
    expect(style.transparency).toBe(75)
  })

  it('背景开关关着时背景按钮不出（画笔例外）', () => {
    const off = { fillBackground: false }
    const rect = drawing('rectangle')
    expect(ids({ ...rect, style: { ...rect.style, ...off } } as Drawing)).not.toContain('background-color')
    const brush = drawing('brush')
    expect(ids({ ...brush, style: { ...brush.style, ...off } } as Drawing)).toContain('background-color')
  })

  it('图标字形有颜色，表情与贴纸没有', () => {
    const icon = drawing('font-icon', { glyph: '<svg fill="currentColor"></svg>' } as Partial<Drawing>)
    const emoji = drawing('font-icon', { glyph: '🙂' } as Partial<Drawing>)
    expect(toolbarGroups(icon).colors).toHaveLength(1)
    expect(toolbarGroups(emoji).colors).toHaveLength(0)
  })
})
