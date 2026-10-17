// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  COLLAPSED_HEIGHT,
  isCollapsed,
  layoutPanes,
  MIN_PANE_HEIGHT,
  NO_PANE_LAYOUT,
  paneAt,
  resizePanes,
  separatorAt,
  toggleCollapsed,
  toggleMaximized,
} from './panes'

describe('窗格布局', () => {
  it('按伸缩系数分高度，分隔线 1px，总高不变', () => {
    const boxes = layoutPanes([3, 1], 401)
    expect(boxes).toEqual([
      { top: 0, height: 300 },
      { top: 301, height: 100 },
    ])
  })

  it('每格至少 30px，放不下时按比例压缩', () => {
    const boxes = layoutPanes([10, 0.1, 0.1], 302)
    expect(boxes.slice(1).map((box) => box.height)).toEqual([MIN_PANE_HEIGHT, MIN_PANE_HEIGHT])
    expect(boxes[0].height).toBe(302 - 2 - 60)
    const tight = layoutPanes([1, 1, 1], 62)
    expect(tight.map((box) => box.height)).toEqual([20, 20, 20])
  })

  it('拖分隔线只在相邻两格之间挪高度，夹在最小高度', () => {
    const next = resizePanes([3, 1, 1], [300, 100, 100], 0, 50)
    expect(next[0] + next[1]).toBeCloseTo(4)
    expect(next[2]).toBe(1)
    expect(layoutPanes(next, 502).map((box) => box.height)).toEqual([350, 50, 100])
    const clamped = resizePanes([3, 1], [300, 100], 0, 500)
    expect(layoutPanes(clamped, 401)[1].height).toBe(MIN_PANE_HEIGHT)
  })

  it('命中：格内返回序号，分隔线 ±4px', () => {
    const boxes = layoutPanes([3, 1], 401)
    expect(paneAt(boxes, 10)).toBe(0)
    expect(paneAt(boxes, 300.5)).toBe(-1)
    expect(paneAt(boxes, 350)).toBe(1)
    expect(separatorAt(boxes, 303)).toBe(0)
    expect(separatorAt(boxes, 290)).toBe(-1)
  })
})

describe('折叠的窗格', () => {
  it('折叠的格收成细条，不参与分配；展开的格分走剩下的，总高不变', () => {
    const boxes = layoutPanes([3, 1, 1], 402, [false, true, false])
    // 400 − 28 = 372，按 3 : 1 分给另外两格。
    expect(boxes.map((box) => box.height)).toEqual([279, COLLAPSED_HEIGHT, 93])
    expect(boxes[2].top + boxes[2].height).toBe(402)
    // 细条高度跟展开的格在不在无关：展开时回到按伸缩系数分的高度。
    expect(layoutPanes([3, 1, 1], 402).map((box) => box.height)).toEqual([240, 80, 80])
  })

  it('总高放不下时细条让给展开的格（展开的格至少 30px）；没有一格展开着当作都展开', () => {
    expect(layoutPanes([1, 1], 62, [false, true]).map((box) => box.height)).toEqual([33, COLLAPSED_HEIGHT])
    const tight = layoutPanes([1, 1], 50, [false, true])
    expect(tight.map((box) => box.height)).toEqual([MIN_PANE_HEIGHT, 19])
    expect(tight[0].height + tight[1].height + 1).toBe(50)
    expect(layoutPanes([3, 1], 401, [true, true])).toEqual(layoutPanes([3, 1], 401))
  })

  it('折叠与最大化的状态：最大化着时别的格都按折叠算，退出后各格自己的折叠还在', () => {
    const layout = { collapsed: ['b'], maximized: 'a' }
    expect(isCollapsed(layout, 'a')).toBe(false)
    expect(isCollapsed(layout, 'b')).toBe(true)
    expect(isCollapsed(layout, 'c')).toBe(true)
    expect(isCollapsed(layout, 'main')).toBe(true)
    expect(isCollapsed({ collapsed: ['b'], maximized: null }, 'c')).toBe(false)
  })

  it('点折叠：没最大化时翻转这一格；最大化着时，点最大化那格 = 退出并折叠它，点别的格 = 退出并展开它', () => {
    expect(toggleCollapsed(NO_PANE_LAYOUT, 'a')).toEqual({ collapsed: ['a'], maximized: null })
    expect(toggleCollapsed({ collapsed: ['a', 'b'], maximized: null }, 'a')).toEqual({
      collapsed: ['b'],
      maximized: null,
    })
    expect(toggleCollapsed({ collapsed: ['b'], maximized: 'a' }, 'a')).toEqual({
      collapsed: ['b', 'a'],
      maximized: null,
    })
    expect(toggleCollapsed({ collapsed: ['b'], maximized: 'a' }, 'b')).toEqual({ collapsed: [], maximized: null })
    expect(toggleCollapsed({ collapsed: [], maximized: 'a' }, 'c')).toEqual({ collapsed: [], maximized: null })
  })

  it('点最大化：这一格最大化（它自己的折叠取消，别的格的留着）；再点一次还原', () => {
    const maximized = toggleMaximized({ collapsed: ['a', 'b'], maximized: null }, 'a')
    expect(maximized).toEqual({ collapsed: ['b'], maximized: 'a' })
    expect(toggleMaximized(maximized, 'a')).toEqual({ collapsed: ['b'], maximized: null })
    expect(toggleMaximized(maximized, 'c')).toEqual({ collapsed: ['b'], maximized: 'c' })
  })
})
