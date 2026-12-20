// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import type { PanelInstance } from '../../panels/kit/types'
import { placeNewPanel } from './catalog-drop'
import { emptyWorkspaceState, serializeWorkspaceState, WORKSPACE_STORAGE_KEY, type StoragePort } from '../model'
import { splitCells, splitLeaves } from '../pane/split-tree'
import { createConsoleController } from '../store'

// 从面板目录拖一个新面板进格子（#2280）：五个落点跟拖已有面板（movePanel，#1840）一样；预览（placeNewPanel 配占位面板）与落下的结果一致。

beforeAll(() => activateLocale('zh-CN'))

const memory = (): StoragePort => {
  const data = new Map<string, string>([[WORKSPACE_STORAGE_KEY, serializeWorkspaceState(emptyWorkspaceState())]])
  return { getItem: (key) => data.get(key) ?? null, setItem: (key, value) => void data.set(key, value) }
}

/** 两格起步：p1 放图表，p2 放自选和交易日志两个标签。 */
function setup() {
  const controller = createConsoleController(memory())
  const workspaceId = controller.store.state.workspace.activeWorkspaceId
  const chart = controller.addWidget(workspaceId, 'p1', 'chart')!
  const watch = controller.addWidget(workspaceId, 'p2', 'watchlist')!
  const log = controller.addWidget(workspaceId, 'p2', 'journal')!
  const layout = () => controller.activeWorkspace().layout
  /** 每格占的矩形（单位正方形），键是格子里面板的种类用加号连起来。 */
  const cells = () => {
    const l = layout()
    const rects = splitCells(l.tree)
    return Object.fromEntries(
      splitLeaves(l.tree).map((id, index) => {
        const { x, y, width, height } = rects[index]
        return [
          l.panes
            .find((pane) => pane.id === id)!
            .widgets.map((widget) => widget.kind)
            .join('+'),
          [x, y, width, height],
        ]
      }),
    )
  }
  return { controller, workspaceId, chart, watch, log, layout, cells }
}

const ghost = (kind: string): PanelInstance => ({
  id: 'ghost',
  kind,
  symbol: null,
  group: null,
  config: { settings: {}, columns: [], toolbar: { hidden: [], order: [] }, layers: [], template: null },
})

describe('dropNewWidget：从目录拖进格子', () => {
  it('拖到图表那一格的左边缘：图表那一格一分为二，新面板在左半，别的格子不动', () => {
    const { controller, workspaceId, layout, cells } = setup()
    const id = controller.dropNewWidget(workspaceId, 'p1', 'left', 'positions')
    expect(id).not.toBeNull()
    expect(layout().panes).toHaveLength(3)
    expect(cells()).toEqual({
      positions: [0, 0, 0.25, 1],
      chart: [0.25, 0, 0.25, 1],
      'watchlist+journal': [0.5, 0, 0.5, 1],
    })
    // 焦点跟着新面板
    const focused = layout().panes.find((pane) => pane.id === layout().focusedPaneId)
    expect(focused?.widgets.map((widget) => widget.id)).toEqual([id])
  })

  it('右、上、下边缘各自切出那一半', () => {
    for (const [zone, expected] of [
      ['right', [0.25, 0, 0.25, 1]],
      ['top', [0, 0, 0.5, 0.5]],
      ['bottom', [0, 0.5, 0.5, 0.5]],
    ] as const) {
      const { controller, workspaceId, cells } = setup()
      expect(controller.dropNewWidget(workspaceId, 'p1', zone, 'positions')).not.toBeNull()
      expect(cells().positions, zone).toEqual(expected)
    }
  })

  it('中间：并进那一格的标签末尾并选中；给了位置就插在那里', () => {
    const { controller, workspaceId, layout } = setup()
    const id = controller.dropNewWidget(workspaceId, 'p2', 'center', 'positions')
    const p2 = () => layout().panes.find((pane) => pane.id === 'p2')!
    expect(p2().widgets.map((widget) => widget.kind)).toEqual(['watchlist', 'journal', 'positions'])
    expect(p2().widgets[p2().activeWidgetIndex].id).toBe(id)
    controller.dropNewWidget(workspaceId, 'p2', 'center', 'orders', {}, { index: 0 })
    expect(p2().widgets.map((widget) => widget.kind)).toEqual(['orders', 'watchlist', 'journal', 'positions'])
    expect(layout().panes).toHaveLength(2)
  })

  it('放不下就不动：切开后一半小于最小宽；不认识的面板种类', () => {
    const { controller, workspaceId } = setup()
    const before = controller.store.state.workspace
    expect(
      controller.dropNewWidget(workspaceId, 'p1', 'left', 'positions', {}, { size: { width: 480, height: 900 } }),
    ).toBeNull()
    expect(controller.dropNewWidget(workspaceId, 'p1', 'left', 'no-such-panel')).toBeNull()
    expect(controller.dropNewWidget(workspaceId, 'p9', 'left', 'positions')).toBeNull()
    expect(controller.store.state.workspace).toBe(before)
  })

  it('拖入进布局历史：撤销一次只撤这一步，前一步点击新开的面板还在', () => {
    const { controller, workspaceId, layout } = setup()
    const logs = controller.addWidget(workspaceId, 'p2', 'logs')!
    const before = layout()
    const depth = () => controller.store.state.layoutHistory[workspaceId]?.undo ?? 0
    const undoBefore = depth()
    const id = controller.dropNewWidget(workspaceId, 'p1', 'bottom', 'help')
    expect(id).not.toBeNull()
    expect(depth()).toBe(undoBefore + 1)

    expect(controller.undoLayout(workspaceId)).toEqual({ ok: true })
    const ids = (l: typeof before) => l.panes.map((pane) => pane.widgets.map((widget) => widget.id))
    expect(ids(layout()).flat()).not.toContain(id)
    expect(ids(layout()).flat()).toContain(logs)
    expect(layout().tree).toEqual(before.tree)
    expect(ids(layout())).toEqual(ids(before))
    expect(depth()).toBe(undoBefore)
  })

  it('预览就是落下后的样子：占位面板算出的分格树与真落下的一致', () => {
    const { controller, workspaceId, layout } = setup()
    for (const zone of ['left', 'right', 'top', 'bottom', 'center'] as const) {
      const state = controller.store.state.workspace
      const preview = placeNewPanel(state, workspaceId, ghost('positions'), 'p2', zone, 'p-new')
      const previewLayout = preview.workspaces.find((item) => item.id === workspaceId)!.layout
      const { controller: other, workspaceId: otherId, layout: otherLayout } = setup()
      expect(other.dropNewWidget(otherId, 'p2', zone, 'positions')).not.toBeNull()
      // 新格子的 id 不同，比形状：每一格的面板种类与矩形
      const shape = (l: typeof previewLayout) => {
        const rects = splitCells(l.tree)
        return splitLeaves(l.tree).map((id, index) => [
          l.panes.find((pane) => pane.id === id)!.widgets.map((widget) => widget.kind),
          rects[index],
        ])
      }
      expect(shape(previewLayout), zone).toEqual(shape(otherLayout()))
      // 预览不动真状态
      expect(controller.store.state.workspace).toBe(state)
      expect(layout().panes).toHaveLength(2)
    }
  })
})
