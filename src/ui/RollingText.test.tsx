// SPDX-License-Identifier: AGPL-3.0-only
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vite-plus/test'
import { RollingText, rollSlots } from './RollingText'

describe('RollingText', () => {
  it('滚动中也只有当前的完整数字：旧字不进文本，只在 data-from 里给 CSS 画', () => {
    const slots = rollSlots('106,977.4', '106,969.4', true)
    expect(slots.map((slot) => slot.char).join('')).toBe('106,977.4')
    expect(slots.filter((slot) => slot.out !== undefined)).toEqual([
      { char: '7', out: '6' },
      { char: '7', out: '9' },
    ])
  })

  it('不滚（十字线看历史、行情太密）时没有旧字', () => {
    expect(rollSlots('106,977.4', '106,969.4', false).every((slot) => slot.out === undefined)).toBe(true)
  })

  it('渲染出来的文本就是当前的数字', () => {
    const html = renderToStaticMarkup(<RollingText text="106,977.4" value={106977.4} animate />)
    expect(html.replace(/<[^>]*>/g, '')).toBe('106,977.4')
  })
})
