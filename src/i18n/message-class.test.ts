// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { classOf, decodeTranslateFlags, EMPTY_CLASS_INDEX } from './message-class'

describe('文案分类', () => {
  const index = { tooltip: new Set(['aB3_-x']), newdata: new Set(['Zz9-_a']) }

  it('哈希 id 按构建时的上下文索引分，没标的是界面', () => {
    expect(classOf('aB3_-x', index)).toBe('tooltip')
    expect(classOf('Zz9-_a', index)).toBe('newdata')
    expect(classOf('qwerty', index)).toBe('interface')
    expect(classOf('aB3_-x', EMPTY_CLASS_INDEX)).toBe('interface')
  })

  it('显式 id 按写法分：最后一段是 description / tip / tooltip / hint 的是提示，newdata. 开头的是新建数据的名字', () => {
    expect(classOf('study.rsi.description', index)).toBe('tooltip')
    expect(classOf('hotkey.chart.zoom.tip', index)).toBe('tooltip')
    expect(classOf('newdata.workspace', index)).toBe('newdata')
    expect(classOf('study.rsi.title', index)).toBe('interface')
    expect(classOf('hotkey.chart.zoom.name', index)).toBe('interface')
  })

  it('存档里读出来的开关：缺的、不是布尔的取默认（开），只有明确的 false 才关', () => {
    expect(decodeTranslateFlags(undefined)).toEqual({ interface: true, tooltip: true, newdata: true })
    expect(decodeTranslateFlags({ tooltip: false, newdata: 0, interface: 'no' })).toEqual({
      interface: true,
      tooltip: false,
      newdata: true,
    })
  })
})
