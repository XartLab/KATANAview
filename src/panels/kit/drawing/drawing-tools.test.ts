// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { applyDrawingToolAction, decodeDrawingTools, EMPTY_DRAWING_TOOLS, MAX_CUSTOM_COLORS } from './drawing-tools'

describe('自定义颜色', () => {
  it('加进去的颜色统一大写，重复的挪到最后', () => {
    let prefs = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, { type: 'addCustomColor', color: '#aabbcc' })
    prefs = applyDrawingToolAction(prefs, { type: 'addCustomColor', color: '#112233' })
    prefs = applyDrawingToolAction(prefs, { type: 'addCustomColor', color: '#AABBCC' })
    expect(prefs.customColors).toEqual(['#112233', '#AABBCC'])
  })

  it('不是 #RRGGBB 的不收，原样返回', () => {
    const next = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, { type: 'addCustomColor', color: 'red' })
    expect(next).toBe(EMPTY_DRAWING_TOOLS)
  })

  it('最多存 20 个，满了丢最早的', () => {
    let prefs = EMPTY_DRAWING_TOOLS
    for (let i = 0; i < MAX_CUSTOM_COLORS + 3; i++)
      prefs = applyDrawingToolAction(prefs, {
        type: 'addCustomColor',
        color: `#0000${i.toString(16).padStart(2, '0')}`,
      })
    expect(prefs.customColors).toHaveLength(MAX_CUSTOM_COLORS)
    expect(prefs.customColors[0]).toBe('#000003')
  })

  it('读回来时丢掉坏项', () => {
    expect(decodeDrawingTools({ customColors: ['#abcdef', 3, 'nope', '#12345'] }).customColors).toEqual(['#ABCDEF'])
    expect(decodeDrawingTools(null)).toEqual(EMPTY_DRAWING_TOOLS)
  })
})

describe('编辑条位置', () => {
  it('拖完存下来，取整；位置没变就原样返回', () => {
    const moved = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, { type: 'setBarPos', pos: { left: 40.4, top: 12.6 } })
    expect(moved.barPos).toEqual({ left: 40, top: 13 })
    expect(applyDrawingToolAction(moved, { type: 'setBarPos', pos: { left: 40, top: 13 } })).toBe(moved)
  })

  it('不是有限数的位置不收；读回来时坏的当没拖过', () => {
    expect(applyDrawingToolAction(EMPTY_DRAWING_TOOLS, { type: 'setBarPos', pos: { left: NaN, top: 1 } })).toBe(
      EMPTY_DRAWING_TOOLS,
    )
    expect(decodeDrawingTools({ barPos: { left: 'a', top: 1 } }).barPos).toBeNull()
    expect(decodeDrawingTools({ barPos: { left: 5, top: 6 } }).barPos).toEqual({ left: 5, top: 6 })
  })
})

describe('收藏条位置与横竖', () => {
  it('拖完存下来，取整；位置没变就原样返回；坏的当没拖过', () => {
    const moved = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, {
      type: 'setFavoritesPos',
      pos: { left: 10.4, top: 20.6 },
    })
    expect(moved.favoritesPos).toEqual({ left: 10, top: 21 })
    expect(applyDrawingToolAction(moved, { type: 'setFavoritesPos', pos: { left: 10, top: 21 } })).toBe(moved)
    expect(applyDrawingToolAction(moved, { type: 'setFavoritesPos', pos: { left: NaN, top: 1 } })).toBe(moved)
    expect(decodeDrawingTools({ favoritesPos: { left: 'x', top: 1 } }).favoritesPos).toBeNull()
    expect(decodeDrawingTools({ favoritesPos: { left: 3, top: 4 } }).favoritesPos).toEqual({ left: 3, top: 4 })
  })

  it('横竖放：默认横；改了存下来，没变原样返回；读回来只认 true', () => {
    expect(EMPTY_DRAWING_TOOLS.favoritesVertical).toBe(false)
    const vertical = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, { type: 'setFavoritesVertical', vertical: true })
    expect(vertical.favoritesVertical).toBe(true)
    expect(applyDrawingToolAction(vertical, { type: 'setFavoritesVertical', vertical: true })).toBe(vertical)
    expect(decodeDrawingTools({ favoritesVertical: true }).favoritesVertical).toBe(true)
    expect(decodeDrawingTools({ favoritesVertical: 'yes' }).favoritesVertical).toBe(false)
  })
})

describe('绘图模板', () => {
  const style = { color: '#ff0000', width: 3, lineStyle: 'dashed' } as never
  const save = (prefs: typeof EMPTY_DRAWING_TOOLS, name: string, text?: string) =>
    applyDrawingToolAction(prefs, { type: 'saveTemplate', kind: 'trend-line', template: { name, style, text } })

  it('每种工具一份，按名字排序（数字按数值比），同名替换', () => {
    let prefs = save(EMPTY_DRAWING_TOOLS, 'b10')
    prefs = save(prefs, 'b2')
    prefs = save(prefs, 'a')
    prefs = save(prefs, 'a', '文字')
    expect(prefs.templates['trend-line'].map((item) => item.name)).toEqual(['a', 'b2', 'b10'])
    expect(prefs.templates['trend-line'][0].text).toBe('文字')
  })

  it('空名字不存；删到没有时整种工具的条目也去掉', () => {
    expect(save(EMPTY_DRAWING_TOOLS, '  ')).toBe(EMPTY_DRAWING_TOOLS)
    const prefs = applyDrawingToolAction(save(EMPTY_DRAWING_TOOLS, 'a'), {
      type: 'deleteTemplate',
      kind: 'trend-line',
      name: 'a',
    })
    expect(prefs.templates).toEqual({})
  })

  it('默认样式：存、清；文字内容不进默认', () => {
    const saved = applyDrawingToolAction(EMPTY_DRAWING_TOOLS, {
      type: 'saveKindDefault',
      kind: 'text',
      style: { ...(style as object), text: '不记' } as never,
    })
    expect(saved.kindDefaults.text).toEqual(style)
    expect(applyDrawingToolAction(saved, { type: 'clearKindDefault', kind: 'text' }).kindDefaults).toEqual({})
  })

  it('读回来时丢掉坏项', () => {
    const decoded = decodeDrawingTools({
      templates: { 'trend-line': [{ name: 'ok', style: {} }, { name: '', style: {} }, 3], bad: 'x' },
      kindDefaults: { a: {}, b: 3 },
    })
    expect(Object.keys(decoded.templates)).toEqual(['trend-line'])
    expect(decoded.templates['trend-line']).toHaveLength(1)
    expect(Object.keys(decoded.kindDefaults)).toEqual(['a'])
  })
})
