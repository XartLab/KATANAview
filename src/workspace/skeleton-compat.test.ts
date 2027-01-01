// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../panels/kit/config'
import { decodeWatchlists } from '../panels/kit/symbol/watchlists'
import type { PanelInstance } from '../panels/kit/types'
import { addPaneWidget, decodeWorkspaceState, emptyWorkspaceState, serializeWorkspaceState, splitPane } from './model'
import { applyMyTemplateAction, decodeMyTemplates, myTemplateWorkspace } from './templates/templates'

const makeWidget = (id: string, kind: PanelInstance['kind'], symbol: string | null): PanelInstance => ({
  id,
  kind,
  symbol,
  group: 'A',
  config: emptyConfig(),
})

// 骨架换件兼容性回归（#3783 守住第 3 条）：用户已存的布局、模板、自选存档在骨架升级前后打开结果一致、字段不丢。
describe('已存布局、模板与自选存档兼容性（#3783）', () => {
  it('多格分栏与多页签布局往返序列化不丢结构与面板设置', () => {
    let state = emptyWorkspaceState()
    const wsId = state.activeWorkspaceId
    const paneId = state.workspaces[0].layout.panes[0].id
    state = addPaneWidget(state, wsId, paneId, makeWidget('w-chart', 'chart', 'BTCUSDT.BINANCE'))
    state = addPaneWidget(state, wsId, paneId, makeWidget('w-book', 'orderBook', 'BTCUSDT.BINANCE'))
    state = splitPane(state, wsId, paneId, 'right', 'pane-compat-2')

    const encoded = serializeWorkspaceState(state)
    const decoded = decodeWorkspaceState(encoded)
    expect(decoded).not.toBeNull()
    expect(decoded!.activeWorkspaceId).toBe(wsId)
    expect(decoded!.workspaces[0].layout.tree).toEqual(state.workspaces[0].layout.tree)
    expect(decoded!.workspaces[0].layout.panes.map((p) => p.widgets.map((w) => [w.kind, w.symbol]))).toEqual(
      state.workspaces[0].layout.panes.map((p) => p.widgets.map((w) => [w.kind, w.symbol])),
    )
    expect(decoded!.workspaces[0].layout.panes[0].activeWidgetIndex).toBe(
      state.workspaces[0].layout.panes[0].activeWidgetIndex,
    )
  })

  it('用户保存的自定义模板解码并重建工作区后保留分栏与组件', () => {
    let state = emptyWorkspaceState()
    const wsId = state.activeWorkspaceId
    const paneId = state.workspaces[0].layout.panes[0].id
    state = addPaneWidget(state, wsId, paneId, makeWidget('w-wl', 'watchlist', null))
    const source = state.workspaces[0]

    const saved = applyMyTemplateAction([], { type: 'save', name: '多屏复盘模板', workspace: source }, () => 'tpl-1')
    expect(saved.ok).toBe(true)
    if (!saved.ok) return

    const decoded = decodeMyTemplates(JSON.parse(JSON.stringify(saved.list)))
    expect(decoded).toHaveLength(1)
    expect(decoded[0].name).toBe('多屏复盘模板')

    const rebuilt = myTemplateWorkspace(decoded[0])
    expect(rebuilt).not.toBeNull()
    expect(rebuilt!.layout.tree).toEqual(source.layout.tree)
    expect(rebuilt!.layout.panes[0].widgets.map((w) => w.kind)).toEqual(['watchlist'])
  })

  it('用户保存的自选列表（含分组、排序、颜色与旗标）解码后无字段丢失', () => {
    const raw = [
      {
        id: 'wl-main',
        name: '核心观察',
        color: 'blue',
        favorite: true,
        sort: { column: 'changePct', descending: true },
        items: [
          { type: 'section', id: 'sec-1', name: '主流币', collapsed: false },
          { type: 'symbol', ref: 'BTCUSDT.BINANCE', addedAt: 1_700_000_000_000, addedPrice: 65000 },
          { type: 'symbol', ref: 'ETHUSDT.BINANCE' },
        ],
      },
    ]
    const lists = decodeWatchlists(raw)
    expect(lists).toHaveLength(1)
    expect(lists[0].id).toBe('wl-main')
    expect(lists[0].name).toBe('核心观察')
    expect(lists[0].color).toBe('blue')
    expect(lists[0].favorite).toBe(true)
    expect(lists[0].sort).toEqual({ column: 'changePct', descending: true })
    expect(lists[0].items).toEqual(raw[0].items)
  })
})
