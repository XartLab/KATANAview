// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import {
  addWorkspace,
  decodeWorkspaceState,
  duplicateWorkspace,
  emptyWorkspaceState,
  importWorkspace,
  renameWorkspace,
  serializeWorkspaceState,
} from '../../workspace/model'
import { decodeAutoName } from './workspace-auto-name'
import { workspaceName } from './workspace-name'

afterEach(() => activateLocale('zh-CN'))

const second = () => addWorkspace(emptyWorkspaceState(), 'ws-2').workspaces[1]

describe('新建数据的名字：存标记，显示时再翻', () => {
  it('新建的工作区默认名跟着语言变，开关关掉就回中文', async () => {
    const workspace = second()
    expect(workspace.autoName).toEqual({ kind: 'tab', n: 2 })
    expect(workspaceName(workspace)).toBe('工作区 2')
    await activateLocale('en')
    expect(workspaceName(workspace)).toBe('Workspace 2')
    await activateLocale('en', {}, { interface: true, tooltip: true, newdata: false })
    expect(workspaceName(workspace)).toBe('工作区 2')
    // 另两类不受影响：界面的文案仍是英文。
    await activateLocale('en', {}, { interface: true, tooltip: false, newdata: true })
    expect(workspaceName(workspace)).toBe('Workspace 2')
  })

  it('用户改过名的照用户写的显示，不随语言变', async () => {
    const state = renameWorkspace(addWorkspace(emptyWorkspaceState(), 'ws-2'), 'ws-2', '我的盘')
    const workspace = state.workspaces[1]
    expect(workspace.autoName).toBeUndefined()
    await activateLocale('en')
    expect(workspaceName(workspace)).toBe('我的盘')
  })

  it('克隆和导入跟着原名：自动名的再翻，用户写的按文字', async () => {
    const base = addWorkspace(emptyWorkspaceState(), 'ws-2')
    const copy = duplicateWorkspace(base, 'ws-3', 'ws-2').workspaces[2]
    const imported = importWorkspace(base, 'ws-4', base.workspaces[1]).workspaces[2]
    expect(workspaceName(copy)).toBe('工作区 2 副本')
    expect(workspaceName(imported)).toBe('工作区 2 导入')
    await activateLocale('en')
    expect(workspaceName(copy)).toBe('Workspace 2 copy')
    expect(workspaceName(imported)).toBe('Workspace 2 imported')

    const named = renameWorkspace(base, 'ws-2', '我的盘')
    const copyOfNamed = duplicateWorkspace(named, 'ws-3', 'ws-2').workspaces[2]
    expect(workspaceName(copyOfNamed)).toBe('我的盘 copy')
  })

  it('存档读回来标记还在；旧存档里没有标记的名字照原样显示', async () => {
    const state = addWorkspace(emptyWorkspaceState(), 'ws-2')
    const back = decodeWorkspaceState(serializeWorkspaceState(state))
    expect(back?.workspaces[1].autoName).toEqual({ kind: 'tab', n: 2 })
    const legacy = JSON.parse(serializeWorkspaceState(state)) as { workspaces: { name: string; autoName?: unknown }[] }
    legacy.workspaces[1] = { ...legacy.workspaces[1], name: 'Tab 2' }
    delete legacy.workspaces[1].autoName
    const old = decodeWorkspaceState(JSON.stringify(legacy))
    await activateLocale('en')
    expect(old && workspaceName(old.workspaces[1])).toBe('Tab 2')
  })

  it('读存档时形状不对的标记当没有（名字兜底），嵌套太深的丢掉', () => {
    expect(decodeAutoName({ kind: 'tab', n: 0 })).toBeUndefined()
    expect(decodeAutoName({ kind: 'copy', of: { kind: 'bogus' } })).toBeUndefined()
    expect(decodeAutoName({ kind: 'copy', of: { kind: 'tab', n: 3 } })).toEqual({
      kind: 'copy',
      of: { kind: 'tab', n: 3 },
    })
    const deep = {
      kind: 'copy',
      of: { kind: 'copy', of: { kind: 'copy', of: { kind: 'copy', of: { kind: 'tab', n: 1 } } } },
    }
    expect(decodeAutoName(deep)).toBeUndefined()
  })
})
