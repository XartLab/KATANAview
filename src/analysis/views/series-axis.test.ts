// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { axisDigits, pointIndex } from './series-axis'
import { pointPosition } from './series-events'

describe('序列图纵轴的小数位', () => {
  it('量程大的整数分不写小数，量程小的多写', () => {
    expect(axisDigits('number', 36, 83)).toBe(0)
    expect(axisDigits('number', 1, 9.9)).toBe(1)
    expect(axisDigits('number', 0.1, 0.9)).toBe(2)
  })

  it('百分比按乘 100 以后的量程算；别的格式不管', () => {
    expect(axisDigits('percent', -0.0574, 0.0339)).toBe(1)
    expect(axisDigits('percent', -0.0063, 0.0008)).toBe(2)
    expect(axisDigits('compact', 0, 5e9)).toBeUndefined()
  })
})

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
