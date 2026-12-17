// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { pointIndex } from './series-axis'
import { pointPosition } from './series-events'

describe('悬停：鼠标的横向位置落在第几点', () => {
  it('只有线：取最近的点，是 pointPosition 的反函数', () => {
    for (let i = 0; i < 30; i++) expect(pointIndex(pointPosition(i, 30, false), 30, false)).toBe(i)
    expect(pointIndex(0.49 / 29, 30, false)).toBe(0)
    expect(pointIndex(0.51 / 29, 30, false)).toBe(1)
  })

  it('有柱：按格算，柱的中心落回自己', () => {
    for (let i = 0; i < 240; i++) expect(pointIndex(pointPosition(i, 240, true), 240, true)).toBe(i)
    expect(pointIndex(0.999, 4, true)).toBe(3)
  })

  it('出了绘图区夹到头尾；一个点、没有点', () => {
    expect(pointIndex(-0.2, 10, false)).toBe(0)
    expect(pointIndex(1.3, 10, true)).toBe(9)
    expect(pointIndex(0.7, 1, false)).toBe(0)
    expect(pointIndex(0.5, 0, false)).toBeNull()
  })
})
