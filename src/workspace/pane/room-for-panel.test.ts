// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../../panels/kit/config'
import type { PanelInstance } from '../../panels/kit/types'
import { defaultLayout, MAX_PANES, type WorkspaceLayout } from '../model'
import { needsRoom, paneShare, placeWithRoom, ROOM_SHARE } from './room-for-panel'
import { splitCells, splitLeaves } from './split-tree'

// 分析组件、回测、研究白板加进小格子时另在底边切一条（#2271 第 2 条）：首屏默认工作区里图表占左边整列（p1，宽 0.62），
// 右列自上而下是自选（p2）、品种详情（p3）、一格页签（p4）。

const widget = (id: string, kind: string): PanelInstance => ({
  id,
  kind,
  symbol: null,
  group: null,
  config: emptyConfig(),
})

describe('paneShare：窗格占工作区的宽高', () => {
  it('图表占左边整列，右列的格子窄而矮', () => {
    const layout = defaultLayout()
    expect(paneShare(layout, 'p1')).toEqual({ width: expect.closeTo(0.62, 3), height: 1 })
    const share = paneShare(layout, 'p2')!
    expect(share.width).toBeCloseTo(0.38, 3)
    expect(share.height).toBeLessThan(0.3)
  })

  it('窗格不在树里：null', () => {
    expect(paneShare(defaultLayout(), 'nope')).toBeNull()
  })
})

describe('needsRoom：要不要另切一条', () => {
  const layout = defaultLayout()

  it('分析组件加进右列的小格子：要；加进整列的图表格：不要（本来就够大）', () => {
    expect(needsRoom(layout, 'analysis', 'p2')).toBe(true)
    expect(needsRoom(layout, 'analysis', 'p4')).toBe(true)
    expect(needsRoom(layout, 'analysis', 'p1')).toBe(false)
  })

  it('回测与研究白板同样；别的面板（图表、深度）不管多小的格子都照旧当页签', () => {
    expect(needsRoom(layout, 'backtest', 'p2')).toBe(true)
    expect(needsRoom(layout, 'whiteboard', 'p2')).toBe(true)
    expect(needsRoom(layout, 'chart', 'p2')).toBe(false)
    expect(needsRoom(layout, 'dom', 'p2')).toBe(false)
  })

  it('目标格子是空的（往空格子里填）：不要', () => {
    const empty: WorkspaceLayout = {
      ...layout,
      panes: layout.panes.map((pane) => (pane.id === 'p2' ? { ...pane, widgets: [], activeWidgetIndex: -1 } : pane)),
    }
    expect(needsRoom(empty, 'analysis', 'p2')).toBe(false)
  })

  it('格子不存在：不要', () => {
    expect(needsRoom(layout, 'analysis', 'nope')).toBe(false)
  })
})

describe('placeWithRoom：在底边切一条', () => {
  it('新窗格全宽、占一半高，放在底边；原来的格子一个不少，焦点给新的，最大化取消', () => {
    const layout = { ...defaultLayout(), maximizedPaneId: 'p2' }
    const added = widget('w-new', 'analysis')
    const next = placeWithRoom(layout, 'p2', added, 'p-new')!
    expect(next.panes.map((pane) => pane.id)).toEqual([...layout.panes.map((pane) => pane.id), 'p-new'])
    expect(next.panes.at(-1)).toEqual({ id: 'p-new', widgets: [added], activeWidgetIndex: 0 })
    expect(next.focusedPaneId).toBe('p-new')
    expect(next.maximizedPaneId).toBeNull()
    const cell = splitCells(next.tree)[splitLeaves(next.tree).indexOf('p-new')]
    expect(cell).toEqual({ x: 0, y: 1 - ROOM_SHARE, width: 1, height: ROOM_SHARE })
    // 原来的格子都缩成上面一半：比例按树里的算，仍然都在。
    expect(splitLeaves(next.tree).sort()).toEqual(next.panes.map((pane) => pane.id).sort())
    expect(paneShare(next, 'p1')!.height).toBeCloseTo(ROOM_SHARE, 6)
  })

  it('不需要另切、窗格满了、新 id 撞了或不合法：null，调用方照旧当页签', () => {
    const layout = defaultLayout()
    expect(placeWithRoom(layout, 'p1', widget('w', 'analysis'), 'p-new')).toBeNull()
    expect(placeWithRoom(layout, 'p2', widget('w', 'chart'), 'p-new')).toBeNull()
    expect(placeWithRoom(layout, 'p2', widget('w', 'analysis'), 'p1')).toBeNull()
    expect(placeWithRoom(layout, 'p2', widget('w', 'analysis'), 'bad id!')).toBeNull()
    const crowded: WorkspaceLayout = {
      ...layout,
      panes: [
        ...layout.panes,
        ...Array.from({ length: MAX_PANES - layout.panes.length }, (_, index) => ({
          id: `x${index}`,
          widgets: [widget(`wx${index}`, 'logs')],
          activeWidgetIndex: 0,
        })),
      ],
    }
    expect(crowded.panes).toHaveLength(MAX_PANES)
    expect(placeWithRoom(crowded, 'p2', widget('w', 'analysis'), 'p-new')).toBeNull()
  })
})
