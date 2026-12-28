// SPDX-License-Identifier: AGPL-3.0-only
// 自选表的行窗口（#2978）：只渲染看得见的一段，两头按 20 项对齐、上下多渲染 800 像素。
import { describe, expect, it } from 'vite-plus/test'
import { CHUNK, OVERSCAN_PX, rowTops, rowWindow, WINDOW_MIN } from './row-window'

describe('行窗口', () => {
  it('一个列表最多 250 只，加分组标题行也不开窗口；「全部」视图一万行才开', () => {
    expect(WINDOW_MIN).toBeGreaterThanOrEqual(250 * 2)
  })

  it('每一项的顶按行高累加：标题行与品种行高度不同', () => {
    expect([...rowTops([28, 40, 40, 28, 40])]).toEqual([0, 28, 68, 108, 136, 176])
  })

  it('一万行、宽松 40 像素：顶上只渲染头几十行，滚到中间只渲染中间一段，到底渲染到最后一行', () => {
    const tops = rowTops(Array.from({ length: 10_000 }, () => 40))
    const top = rowWindow(tops, 0, 600)
    expect(top.start).toBe(0)
    // 可见 15 行 + 下面多渲染 800 像素（20 行），对齐到 20 的倍数。
    expect(top.end).toBe(40)
    const middle = rowWindow(tops, 200_000, 600)
    expect(middle.start).toBe(Math.floor((5000 - OVERSCAN_PX / 40) / CHUNK) * CHUNK)
    expect(middle.end - middle.start).toBeLessThanOrEqual(80)
    expect(rowWindow(tops, 400_000 - 600, 600).end).toBe(10_000)
  })

  it('两头按 20 项对齐：一行一行地滚，窗口平均滚 20 行才换一次，表不跟着每一帧重渲染', () => {
    const tops = rowTops(Array.from({ length: 10_000 }, () => 40))
    let changes = 0
    let before = rowWindow(tops, 100_000, 600)
    for (let step = 1; step <= 200; step += 1) {
      const next = rowWindow(tops, 100_000 + step * 40, 600)
      if (next.start !== before.start || next.end !== before.end) changes += 1
      before = next
    }
    // 200 行里两头各换 10 次。
    expect(changes).toBeLessThanOrEqual(20)
  })

  it('没有项是空窗口', () => {
    expect(rowWindow(rowTops([]), 0, 600)).toEqual({ start: 0, end: 0 })
  })
})
