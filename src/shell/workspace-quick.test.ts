// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { addWorkspace, emptyWorkspaceState } from '../workspace/model'
import { recentWorkspaces } from './menus/WorkspaceQuickMenu'

// 「.」快捷菜单的最近（#726）。
describe('快捷菜单的最近', () => {
  it('不含正在看的，按最近打开排，最多 5 个', () => {
    let state = emptyWorkspaceState()
    for (let n = 2; n <= 8; n++) state = addWorkspace(state, `ws-${n}`)
    const workspaces = state.workspaces.map((item, index) => ({ ...item, openedAt: 1000 + index }))
    const recents = recentWorkspaces(workspaces, 'ws-8')
    expect(recents).toHaveLength(5)
    expect(recents.map((item) => item.id)).toEqual(['ws-7', 'ws-6', 'ws-5', 'ws-4', 'ws-3'])
    expect(recents.some((item) => item.id === 'ws-8')).toBe(false)
  })

  it('已收藏的不再出现在最近里', () => {
    let state = emptyWorkspaceState()
    for (let n = 2; n <= 4; n++) state = addWorkspace(state, `ws-${n}`)
    const workspaces = state.workspaces.map((item, index) => ({
      ...item,
      openedAt: 1000 + index,
      ...(item.id === 'ws-3' ? { favorite: true as const } : {}),
    }))
    const ids = recentWorkspaces(workspaces, 'ws-4').map((item) => item.id)
    expect(ids).not.toContain('ws-3')
    expect(ids).toContain('ws-2')
  })
})
