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
