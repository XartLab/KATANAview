// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  addWorkspace,
  decodeWorkspaceState,
  duplicateWorkspace,
  emptyWorkspaceState,
  serializeWorkspaceState,
  toggleWorkspaceFavorite,
} from './model'

// 工作区收藏（#726）：存进存档、读得回来，克隆不带星。
describe('工作区收藏', () => {
  const base = addWorkspace(emptyWorkspaceState(), 'ws-2')

  it('切换收藏，再切换取消，存档里读得回来', () => {
    const starred = toggleWorkspaceFavorite(base, 'ws-2')
    expect(starred.workspaces.find((item) => item.id === 'ws-2')?.favorite).toBe(true)
    const restored = decodeWorkspaceState(serializeWorkspaceState(starred))
    expect(restored?.workspaces.find((item) => item.id === 'ws-2')?.favorite).toBe(true)
    const cleared = toggleWorkspaceFavorite(starred, 'ws-2')
    expect(cleared.workspaces.find((item) => item.id === 'ws-2')).not.toHaveProperty('favorite')
  })

  it('克隆不带星', () => {
    const starred = toggleWorkspaceFavorite(base, 'ws-2')
    const copy = duplicateWorkspace(starred, 'ws-3', 'ws-2')
    expect(copy.workspaces.find((item) => item.id === 'ws-3')).not.toHaveProperty('favorite')
  })

  it('favorite 不是 true 的存档读不出来', () => {
    const raw = JSON.parse(serializeWorkspaceState(base)) as { workspaces: Record<string, unknown>[] }
    raw.workspaces[0].favorite = 'yes'
    expect(decodeWorkspaceState(JSON.stringify(raw))).toBeNull()
  })
})
