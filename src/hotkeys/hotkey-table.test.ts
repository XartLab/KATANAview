// SPDX-License-Identifier: AGPL-3.0-only
import { areHotkeysEqual, validateHotkey, type Hotkey } from '@tanstack/hotkeys'
import { describe, expect, it } from 'vite-plus/test'
import { HOTKEY_CATEGORIES, HOTKEY_SCOPES, HOTKEYS, type HotkeyDef } from './hotkey-table'

// 快捷键表的完整性（#239）。表里的 id、中文名、分类、范围、键写错了，这里先红。

const defs: readonly HotkeyDef[] = HOTKEYS
const PLATFORMS = ['mac', 'windows', 'linux'] as const
/** 表里的键是字符串，库的类型要求字面量模板；写错的键由校验那条测试抓。 */
const same = (a: string, b: string, platform: (typeof PLATFORMS)[number]) =>
  areHotkeysEqual(a as Hotkey, b as Hotkey, platform)
const pairs = <T>(items: readonly T[]) => items.flatMap((a, i) => items.slice(i + 1).map((b) => [a, b] as const))

describe('快捷键表', () => {
  it('动作 ID 不重复', () => {
    const ids = defs.map((def) => def.id)
    expect(new Set(ids).size).toBe(ids.length)
  })

  it('每个动作都有中文名、已知的分类和范围', () => {
    for (const def of defs) {
      expect(def.name, def.id).toMatch(/[一-鿿]/)
      expect(Object.keys(HOTKEY_CATEGORIES), def.id).toContain(def.category)
      expect(Object.keys(HOTKEY_SCOPES), def.id).toContain(def.scope)
    }
  })

  it('每个分类下都至少有一个动作', () => {
    for (const category of Object.keys(HOTKEY_CATEGORIES))
      expect(defs.some((def) => def.category === category)).toBe(true)
  })

  it('每个默认键都是 @tanstack/hotkeys 认得的写法', () => {
    for (const def of defs)
      for (const keys of def.keys) expect(validateHotkey(keys), `${def.id} ${keys}`).toMatchObject({ valid: true })
  })

  it('同一个动作的几个键互不相同', () => {
    for (const def of defs)
      for (const [a, b] of pairs(def.keys)) expect(same(a, b, 'windows'), `${def.id} ${a} ${b}`).toBe(false)
  })

  for (const platform of PLATFORMS) {
    it(`同一范围内没有两个动作共用一个键（${platform}）`, () => {
      const clashes: string[] = []
      for (const [a, b] of pairs(defs)) {
        if (a.scope !== b.scope) continue
        for (const x of a.keys)
          for (const y of b.keys) if (same(x, y, platform)) clashes.push(`${a.id} / ${b.id}：${x}`)
      }
      expect(clashes).toEqual([])
    })

    it(`面板里的键不跟全局的键撞（全局的监听在整个窗口上，${platform}）`, () => {
      const clashes: string[] = []
      for (const global of defs.filter((def) => def.scope === 'global'))
        for (const other of defs.filter((def) => def.scope !== 'global'))
          for (const x of global.keys)
            for (const y of other.keys) if (same(x, y, platform)) clashes.push(`${global.id} / ${other.id}：${x}`)
      expect(clashes).toEqual([])
    })
  }

  it('布局的撤销、重做（#2278）跟图表的撤销同键、不同范围；工作区范围的键不跟图表以外的面板撞', () => {
    expect(defs.find((def) => def.id === 'workspace.undoLayout')).toMatchObject({ scope: 'workspace', keys: ['Mod+Z'] })
    expect(defs.find((def) => def.id === 'workspace.redoLayout')?.keys).toEqual(
      defs.find((def) => def.id === 'chart.redo')?.keys,
    )
    const clashes: string[] = []
    for (const own of defs.filter((def) => def.scope === 'workspace'))
      for (const other of defs.filter((def) => def.scope !== 'workspace' && def.scope !== 'chart'))
        for (const x of own.keys)
          for (const y of other.keys) if (same(x, y, 'windows')) clashes.push(`${own.id} / ${other.id}：${x}`)
    expect(clashes).toEqual([])
  })

  it('Ctrl/Cmd+/ 是全局的「快捷键列表」，裸 / 仍是图上的添加指标（#698）', () => {
    expect(defs.find((def) => def.id === 'app.shortcuts')).toMatchObject({ scope: 'global', keys: ['Mod+/'] })
    expect(defs.find((def) => def.id === 'chart.indicators')).toMatchObject({ scope: 'chart', keys: ['/'] })
  })

  it('「问 Agent」是当前聚焦的面板里的 Ctrl/Cmd+I（#786），不跟图表、表格的键撞', () => {
    expect(defs.find((def) => def.id === 'agent.ask')).toMatchObject({
      name: '问 Agent',
      scope: 'panel',
      category: 'agent',
      keys: ['Mod+I'],
    })
    // 图上的 Alt+I 是反转价格轴，不是它
    expect(defs.find((def) => def.id === 'chart.invertScale')?.keys).toEqual(['Alt+I'])
  })

  it('「打开 Agent 会话」是全局的 Ctrl/Cmd+J（#2378），跟「问 Agent」的 Mod+I 是两个动作，也不抢命令搜索的 Mod+K', () => {
    expect(defs.find((def) => def.id === 'agent.open')).toMatchObject({
      name: '打开 Agent 会话',
      scope: 'global',
      category: 'agent',
      keys: ['Mod+J'],
    })
    for (const platform of PLATFORMS) {
      expect(same('Mod+J', 'Mod+I', platform)).toBe(false)
      expect(same('Mod+J', 'Mod+K', platform)).toBe(false)
    }
  })

  it('收藏周期的默认键是 Alt+1…Alt+9、Alt+0，裸数字留给「改周期」小框（#225）', () => {
    const favorites = defs.filter((def) => def.id.startsWith('chart.favorite.'))
    expect(favorites.map((def) => [def.id, def.keys])).toEqual(
      ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((digit) => [`chart.favorite.${digit}`, [`Alt+${digit}`]]),
    )
  })

  it('最大化当前格子是全局的 Alt+Enter（照 TradingView），不是输入法切换用的 Ctrl+Space，也不是图上读数模式的裸 Enter', () => {
    expect(defs.find((def) => def.id === 'workspace.maximizePane')).toMatchObject({
      scope: 'global',
      keys: ['Alt+Enter'],
    })
    for (const platform of PLATFORMS) {
      expect(same('Alt+Enter', 'Ctrl+Space', platform)).toBe(false)
      expect(same('Alt+Enter', 'Enter', platform)).toBe(false)
    }
  })
})
