// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../panels/kit/config'
import type { PanelKind } from '../panels/catalog'
import type { PanelInstance } from '../panels/kit/types'
import {
  activeWorkspace,
  applyLayoutPreset,
  chartNeighbour,
  defaultLayout,
  emptyWorkspaceState,
  type WorkspaceLayout,
  type WorkspaceState,
} from './model'
import { createPresetTree, splitLeaves } from './split-tree'

// 套用多图排列预设与 Tab / Shift+Tab 切当前图（#706）。

const widget = (id: string, kind: PanelKind = 'chart'): PanelInstance => ({
  id,
  kind,
  symbol: null,
  group: null,
  config: emptyConfig(),
})
let made = 0
const newChart = () => widget(`new${(made += 1)}`)
const ids = (prefix: string, count: number) => Array.from({ length: count }, (_, index) => `${prefix}${index + 1}`)

const withLayout = (layout: WorkspaceLayout): WorkspaceState => {
  const state = emptyWorkspaceState()
  return { ...state, workspaces: [{ ...state.workspaces[0], layout }] }
}
const layoutOf = (state: WorkspaceState) => activeWorkspace(state).layout
const apply = (state: WorkspaceState, preset: Parameters<typeof applyLayoutPreset>[2]) =>
  applyLayoutPreset(state, state.activeWorkspaceId, preset, ids('n', 9), newChart)
const allWidgetIds = (layout: WorkspaceLayout) =>
  layout.panes.flatMap((pane) => pane.widgets.map((item) => item.id)).sort()

/** 三格并排，各放一张图 A、B、C（阅读顺序 A、B、C）。 */
const threeCharts = (): WorkspaceState =>
  withLayout({
    panes: [
      { id: 'pa', widgets: [widget('A')], activeWidgetIndex: 0 },
      { id: 'pb', widgets: [widget('B')], activeWidgetIndex: 0 },
      { id: 'pc', widgets: [widget('C')], activeWidgetIndex: 0 },
    ],
    tree: createPresetTree('3-cols', ['pa', 'pb', 'pc'])!,
    focusedPaneId: 'pb',
    maximizedPaneId: null,
  })

describe('套用多图排列预设', () => {
  it('空工作区选 2×2：四格，全是没选品种的空图；原来的空格子收掉', () => {
    const layout = layoutOf(apply(emptyWorkspaceState(), '4-grid'))
    expect(layout.panes).toHaveLength(4)
    expect(layout.panes.every((pane) => pane.widgets.length === 1 && pane.widgets[0].kind === 'chart')).toBe(true)
    expect(layout.panes.every((pane) => pane.widgets[0].symbol === null)).toBe(true)
    expect(layout.tree).toEqual(createPresetTree('4-grid', ['p1', 'n1', 'n2', 'n3']))
    expect(layout.focusedPaneId).toBe('p1')
  })

  it('首屏默认工作区选 2×2：只把图表那块分成四格，账户、运行中心、持仓与订单原样留着', () => {
    const base = withLayout(defaultLayout())
    const before = layoutOf(base)
    const chartPane = before.panes.find((pane) => pane.id === 'p4')!
    const layout = layoutOf(apply(base, '4-grid'))
    expect(splitLeaves(layout.tree)).toEqual(['p1', 'p2', 'p3', 'p4', 'n1', 'n2', 'n3'])
    // 原来那张图还在第一格（同一个面板实例），同格的自选标签跟着它；后三格是新的空图。
    expect(layout.panes.find((pane) => pane.id === 'p4')!.widgets).toEqual(chartPane.widgets)
    for (const id of ['n1', 'n2', 'n3'])
      expect(layout.panes.find((pane) => pane.id === id)!.widgets.map((item) => item.kind)).toEqual(['chart'])
    for (const id of ['p1', 'p2', 'p3'])
      expect(layout.panes.find((pane) => pane.id === id)).toEqual(before.panes.find((pane) => pane.id === id))
    // 外面的分割（图表块占的比例）不变。
    expect(layout.tree.kind === 'split' && layout.tree.ratio).toBe(0.38)
  })

  it('已有的图按阅读顺序一张一格填进去；格子沿用图原来的窗格 id', () => {
    const layout = layoutOf(apply(threeCharts(), '3-rows'))
    expect(splitLeaves(layout.tree)).toEqual(['pa', 'pb', 'pc'])
    expect(layout.panes.map((pane) => [pane.id, pane.widgets.map((item) => item.id)])).toEqual([
      ['pa', ['A']],
      ['pb', ['B']],
      ['pc', ['C']],
    ])
    // 焦点跟着原来焦点格里的那张图（B）。
    expect(layout.focusedPaneId).toBe('pb')
  })

  it('图比格子多：多出来的图当标签放进最后一格，一张不丢', () => {
    const base = threeCharts()
    const layout = layoutOf(apply(base, '2-cols'))
    expect(layout.panes.map((pane) => [pane.id, pane.widgets.map((item) => item.id)])).toEqual([
      ['pa', ['A']],
      ['pb', ['B', 'C']],
    ])
    expect(allWidgetIds(layout)).toEqual(allWidgetIds(layoutOf(base)))
    expect(layout.tree).toEqual(createPresetTree('2-cols', ['pa', 'pb']))
  })

  it('图表那格里原来跟图同格的非图表面板留在第一格当标签；别的格子里的图被拿走、非图表面板留下', () => {
    const base = withLayout({
      panes: [
        { id: 'pa', widgets: [widget('A'), widget('pos', 'positions')], activeWidgetIndex: 1 },
        { id: 'pw', widgets: [widget('watch', 'watchlist'), widget('B')], activeWidgetIndex: 1 },
      ],
      tree: createPresetTree('2-cols', ['pa', 'pw'])!,
      focusedPaneId: 'pw',
      maximizedPaneId: null,
    })
    const layout = layoutOf(apply(base, '2-rows'))
    expect(layout.panes.map((pane) => [pane.id, pane.widgets.map((item) => item.id), pane.activeWidgetIndex])).toEqual([
      ['pa', ['A', 'pos'], 0],
      ['n1', ['B'], 0],
      ['pw', ['watch'], 0],
    ])
    expect(splitLeaves(layout.tree)).toEqual(['pa', 'n1', 'pw'])
    expect(allWidgetIds(layout)).toEqual(allWidgetIds(layoutOf(base)))
    // 焦点格的当前标签是 B，焦点跟到 B 所在的格子。
    expect(layout.focusedPaneId).toBe('n1')
  })

  it('当前图是被收进末格当标签的那张：焦点跟到末格，末格的当前标签就是它', () => {
    const base = withLayout({ ...layoutOf(threeCharts()), focusedPaneId: 'pc' })
    const layout = layoutOf(apply(base, '2-cols'))
    expect(layout.focusedPaneId).toBe('pb')
    const last = layout.panes.find((pane) => pane.id === 'pb')!
    expect(last.widgets[last.activeWidgetIndex].id).toBe('C')
  })

  it('焦点原来在留下来的非图表窗格上：套用后焦点还在那里', () => {
    const base = withLayout({
      panes: [
        { id: 'pa', widgets: [widget('A')], activeWidgetIndex: 0 },
        { id: 'pw', widgets: [widget('watch', 'watchlist')], activeWidgetIndex: 0 },
      ],
      tree: createPresetTree('2-cols', ['pa', 'pw'])!,
      focusedPaneId: 'pw',
      maximizedPaneId: null,
    })
    expect(layoutOf(apply(base, '4-grid')).focusedPaneId).toBe('pw')
  })

  it('同一个预设再套一次，格子 id 和图的位置都不变', () => {
    const once = apply(withLayout(defaultLayout()), '4-grid')
    const twice = applyLayoutPreset(once, once.activeWorkspaceId, '4-grid', ids('m', 9), newChart)
    expect(layoutOf(twice).tree).toEqual(layoutOf(once).tree)
    expect(allWidgetIds(layoutOf(twice))).toEqual(allWidgetIds(layoutOf(once)))
  })

  it('放不下就不套用、原样返回：最后一格的标签超上限，或新窗格 id 不够', () => {
    const many = withLayout({
      panes: ids('p', 9).map((id, index) => ({ id, widgets: [widget(`c${index}`)], activeWidgetIndex: 0 })),
      tree: createPresetTree('9-cols', ids('p', 9))!,
      focusedPaneId: 'p1',
      maximizedPaneId: null,
    })
    expect(apply(many, '1')).toBe(many)
    const empty = emptyWorkspaceState()
    expect(applyLayoutPreset(empty, empty.activeWorkspaceId, '4-grid', ['n1'], newChart)).toBe(empty)
  })

  it('最大化取消', () => {
    const base = threeCharts()
    const maximized = withLayout({ ...layoutOf(base), maximizedPaneId: 'pa' })
    expect(layoutOf(apply(maximized, '3-rows')).maximizedPaneId).toBeNull()
  })
})

describe('Tab / Shift+Tab 切当前图的顺序', () => {
  const layout = layoutOf(apply(withLayout(defaultLayout()), '4-grid'))

  it('按阅读顺序：下一张、上一张；到头了是 null（不绕回，Tab 留给浏览器）', () => {
    expect(chartNeighbour(layout, 'p4', 'next')).toBe('n1')
    expect(chartNeighbour(layout, 'n1', 'next')).toBe('n2')
    expect(chartNeighbour(layout, 'n3', 'previous')).toBe('n2')
    expect(chartNeighbour(layout, 'n1', 'previous')).toBe('p4')
    expect(chartNeighbour(layout, 'p4', 'previous')).toBeNull()
    expect(chartNeighbour(layout, 'n3', 'next')).toBeNull()
  })

  it('当前标签不是图表的格子不算；不是图的格子本身没有邻居', () => {
    expect(chartNeighbour(layout, 'p2', 'next')).toBeNull()
    const hidden: WorkspaceLayout = {
      ...layout,
      panes: layout.panes.map((pane) =>
        pane.id === 'n1'
          ? { ...pane, widgets: [...pane.widgets, widget('w', 'watchlist')], activeWidgetIndex: 1 }
          : pane,
      ),
    }
    expect(chartNeighbour(hidden, 'p4', 'next')).toBe('n2')
    expect(chartNeighbour(hidden, 'n2', 'previous')).toBe('p4')
  })
})
