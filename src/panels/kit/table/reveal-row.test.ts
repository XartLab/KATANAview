// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { inView, revealTop } from './reveal-row'

// 行高 24、表头 28（粘在顶上，盖住滚动区的前 28 像素）；第 n 行占内容里 28 + 24n 起的 24 像素。
const at = (index: number) => ({ top: 28 + index * 24, height: 24, head: 28 })

describe('滚到要看的那一行', () => {
  it('在下面看不见：滚到刚好露出整行；在上面看不见：滚到贴着表头', () => {
    expect(revealTop(at(30), { top: 0, height: 200 })).toBe(28 + 31 * 24 - 200)
    expect(revealTop(at(2), { top: 400, height: 200 })).toBe(2 * 24)
  })

  it('已经整行看得见就不动', () => {
    expect(revealTop(at(3), { top: 0, height: 200 })).toBe(0)
    expect(revealTop(at(10), { top: 100, height: 300 })).toBe(100)
  })

  it('被表头盖住一半、被底边截掉一半都算没看见', () => {
    expect(inView(at(2), { top: 60, height: 200 })).toBe(false)
    expect(inView(at(6), { top: 0, height: 190 })).toBe(false)
    expect(inView(at(6), { top: 0, height: 196 })).toBe(true)
  })

  it('滚一次就到位：再算一遍不再动', () => {
    for (const height of [60, 120, 200, 900])
      for (const start of [0, 100, 5000]) {
        const once = revealTop(at(40), { top: start, height })
        expect(revealTop(at(40), { top: once, height })).toBe(once)
        expect(inView(at(40), { top: once, height })).toBe(true)
      }
  })
})
