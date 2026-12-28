// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { fitWidth, formatSort, parseSort } from './data-table-model'

describe('排序设置的写法', () => {
  it('来回转换；不认识的列或方向当作不排', () => {
    expect(parseSort('time:desc', ['time', 'qty'])).toEqual({ id: 'time', desc: true })
    expect(parseSort('qty:asc', ['time', 'qty'])).toEqual({ id: 'qty', desc: false })
    expect(parseSort('gone:asc', ['time'])).toBeNull()
    expect(parseSort('time:sideways', ['time'])).toBeNull()
    expect(parseSort('', ['time'])).toBeNull()
    expect(parseSort(3, ['time'])).toBeNull()
    expect(formatSort({ id: 'time', desc: true })).toBe('time:desc')
    expect(formatSort(null)).toBe('')
  })
})

describe('数字列自动加宽', () => {
  it('写一次就到位：写进去还没画出来（正在拖列宽、同一次提交里又量了一遍）时，再量也不再加', () => {
    // 字要 113，格子还停在 111（拖着的宽度盖住了存着的）：以前每量一遍都在存着的列宽上加 2，一路加到 480，React 报更新太深
    const cell = { text: 105, padding: 8, content: 113 }
    let stored = 110
    let writes = 0
    for (let pass = 0; pass < 200; pass++) {
      const next = fitWidth(cell, stored)
      if (next === null) break
      stored = next
      writes += 1
    }
    expect(writes).toBe(1)
    expect(stored).toBeGreaterThanOrEqual(113)
    expect(stored).toBeLessThan(125)
  })

  it('列已经够宽不写；太长的数字封顶', () => {
    expect(fitWidth({ text: 50, padding: 8, content: 58 }, 110)).toBeNull()
    expect(fitWidth({ text: 900, padding: 8, content: 908 }, 110)).toBe(480)
    expect(fitWidth({ text: 900, padding: 8, content: 908 }, 480)).toBeNull()
  })
})
