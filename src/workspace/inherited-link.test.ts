// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { emptyConfig } from '../panels/kit/config'
import type { PanelInstance } from '../panels/kit/types'
import { activeWorkspace, emptyWorkspaceState, inheritedLink, type WorkspaceState } from './model'

// 新开的面板继承联动组的品种（#1452）：纯函数，直接摆出各种组合。

const widget = (id: string, group: PanelInstance['group'], symbol: string | null): PanelInstance => ({
  id,
  kind: 'chart',
  symbol,
  group,
  config: emptyConfig(),
})

const withWidgets = (first: PanelInstance[], second: PanelInstance[], active = 0): WorkspaceState => {
  const state = emptyWorkspaceState()
  const workspace = activeWorkspace(state)
  const panes = [
    { ...workspace.layout.panes[0], widgets: first, activeWidgetIndex: active },
    { ...workspace.layout.panes[1], widgets: second, activeWidgetIndex: second.length > 0 ? 0 : -1 },
  ]
  return { ...state, workspaces: [{ ...workspace, layout: { ...workspace.layout, panes } }] }
}

describe('inheritedLink', () => {
  it('那一格当前页签在联动组、自己有品种：用它的组和品种', () => {
    const state = withWidgets([widget('a', 'B', 'X.SIM')], [])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p1')).toEqual({ group: 'B', symbol: 'X.SIM' })
  })

  it('当前页签在组里但没有品种：取同组里第一个有品种的面板；别的组的不算', () => {
    const state = withWidgets([widget('a', 'A', null)], [widget('b', 'B', 'OTHER.SIM'), widget('c', 'A', 'Y.SIM')])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p1')).toEqual({ group: 'A', symbol: 'Y.SIM' })
  })

  it('整个组都没有品种：进组，品种为空', () => {
    const state = withWidgets([widget('a', 'A', null)], [widget('b', 'A', null)])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p1')).toEqual({ group: 'A', symbol: null })
  })

  it('格子或工作区不存在：不联动，品种为空', () => {
    const state = withWidgets([widget('a', 'A', 'X.SIM')], [])
    const none = { group: null, symbol: null }
    expect(inheritedLink(state, state.activeWorkspaceId, 'nope')).toEqual(none)
    expect(inheritedLink(state, 'nope', 'p1')).toEqual(none)
  })

  it('给不出组、工作区里没有任何面板在组里：进 A，品种为空（空格子也一样）', () => {
    const state = withWidgets([widget('a', null, 'X.SIM')], [])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p1')).toEqual({ group: 'A', symbol: null })
    expect(inheritedLink(state, state.activeWorkspaceId, 'p2')).toEqual({ group: 'A', symbol: null })
  })

  it('给不出组、在组的面板都在同一个组：进那个组，取组眼下的品种', () => {
    const state = withWidgets([widget('a', 'B', 'X.SIM'), widget('b', 'B', null)], [])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p2')).toEqual({ group: 'B', symbol: 'X.SIM' })
  })

  it('给不出组、工作区里有两个以上的组：不联动', () => {
    const state = withWidgets([widget('a', 'A', 'X.SIM')], [widget('b', 'B', 'Y.SIM'), widget('c', null, null)])
    expect(inheritedLink(state, state.activeWorkspaceId, 'p2')).toEqual({ group: 'B', symbol: 'Y.SIM' })
    const crowded = withWidgets([widget('a', 'A', 'X.SIM'), widget('d', null, null)], [widget('b', 'B', 'Y.SIM')], 1)
    expect(inheritedLink(crowded, crowded.activeWorkspaceId, 'p1')).toEqual({ group: null, symbol: null })
  })

  it('取的是当前页签，不是格子里别的页签', () => {
    const state = withWidgets([widget('a', 'A', 'X.SIM'), widget('b', 'B', 'Z.SIM')], [], 1)
    expect(inheritedLink(state, state.activeWorkspaceId, 'p1')).toEqual({ group: 'B', symbol: 'Z.SIM' })
  })
})
