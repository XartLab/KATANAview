// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { HOTKEY_CATEGORIES, HOTKEYS } from '../../hotkeys/hotkey-table'
import { hotkeyGroups, rejectHotkey } from './hotkey-settings-model'

// 设置 › 快捷键的纯逻辑（#239）：分组、搜索、录到的键能不能存。

beforeAll(() => activateLocale('zh-CN'))

describe('分组与搜索', () => {
  it('不搜时按分类列出表里的全部动作，分类的顺序即表里的顺序', () => {
    const groups = hotkeyGroups('', {}, 'windows')
    expect(groups.map((group) => group.category)).toEqual(Object.keys(HOTKEY_CATEGORIES))
    expect(groups.flatMap((group) => group.defs).length).toBe(HOTKEYS.length)
  })

  it('按动作名、分类名、键都能搜；键按这台电脑的写法和表里的写法都认', () => {
    const ids = (query: string, platform: 'mac' | 'windows' = 'windows') =>
      hotkeyGroups(query, {}, platform).flatMap((group) => group.defs.map((def) => def.id))
    expect(ids('截图')).toEqual(['chart.screenshot'])
    expect(ids('ctrl+shift+s')).toEqual(['chart.screenshot'])
    expect(ids('Mod+Shift+S')).toEqual(['chart.screenshot'])
    expect(ids('⌘', 'mac')).toContain('chart.screenshot')
    expect(ids('磁带')).toEqual(['tape.clear'])
    expect(ids('没有这个动作')).toEqual([])
  })

  it('搜的是现在的键：改过的按改过的搜', () => {
    const ids = (query: string) =>
      hotkeyGroups(query, { 'chart.resetView': ['Alt+Y'] }, 'windows').flatMap((group) =>
        group.defs.map((def) => def.id),
      )
    expect(ids('alt+y')).toEqual(['chart.resetView'])
    expect(ids('alt+r')).not.toContain('chart.resetView')
  })
})

describe('录到的键能不能存', () => {
  it('没撞车能存', () => {
    expect(rejectHotkey('chart.resetView', 'Alt+Y', {}, 'windows')).toBeNull()
  })

  it('撞车不存，原因里写明撞了谁', () => {
    expect(rejectHotkey('chart.resetView', 'Alt+G', {}, 'windows')).toBe(
      'Alt+G 已经给了「转到日期」（图表面板），没有存',
    )
  })

  it('全局的键要带 Ctrl / ⌘ / Alt', () => {
    expect(rejectHotkey('workspace.next', 'F7', {}, 'windows')).toMatch(/快捷键需带 Ctrl/)
    expect(rejectHotkey('workspace.next', 'Mod+F7', {}, 'windows')).toBeNull()
  })
})
