// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { EVENT_GAP, EVENT_LANES, pointPosition, stackEvents, type SeriesEvent } from './series-events'

const at = (index: number, label = `e${index}`): SeriesEvent => ({ index, label })

describe('事件旗的叠法', () => {
  it('点的位置：只有线时首尾在 0 与 1，有柱时每点占一格取中心', () => {
    expect(pointPosition(0, 5, false)).toBe(0)
    expect(pointPosition(4, 5, false)).toBe(1)
    expect(pointPosition(0, 4, true)).toBe(0.125)
    expect(pointPosition(0, 1, false)).toBe(0.5)
  })

  it('同一点的事件叠成一面旗，次序不变', () => {
    const flags = stackEvents([at(5, 'a'), at(5, 'b'), at(5, 'c')], 100, false)
    expect(flags).toHaveLength(1)
    expect(flags[0]!.events.map((event) => event.label)).toEqual(['a', 'b', 'c'])
  })

  it('离得远的旗都在第 0 道；近的换道；道用完叠进左边最近的旗，事件一条不少', () => {
    const far = stackEvents([at(0), at(50), at(99)], 100, false)
    expect(far.map((flag) => flag.lane)).toEqual([0, 0, 0])
    // 一格 1%：相邻五点都在 EVENT_GAP 以内。
    const near = stackEvents([at(10), at(11), at(12), at(13), at(14)], 100, false)
    expect(near.map((flag) => flag.lane).slice(0, EVENT_LANES)).toEqual([0, 1, 2])
    expect(near).toHaveLength(EVENT_LANES)
    expect(near.flatMap((flag) => flag.events)).toHaveLength(5)
    expect(near.at(-1)!.events.map((event) => event.label)).toEqual(['e12', 'e13', 'e14'])
    expect(EVENT_GAP).toBeGreaterThan(0.05)
  })

  it('不按给的次序也按横轴排', () => {
    const flags = stackEvents([at(90), at(10)], 100, false)
    expect(flags.map((flag) => flag.index)).toEqual([10, 90])
  })

  it('靠右的旗向左展开：按实际占的区间排道，不只看锚点距离', () => {
    // 0.5 处向右占到 0.67，0.68 处向左占 0.51 起：锚点隔得够远，占位是叠的。
    expect(stackEvents([at(120), at(163)], 241, false).map((flag) => flag.lane)).toEqual([0, 1])
  })
})
