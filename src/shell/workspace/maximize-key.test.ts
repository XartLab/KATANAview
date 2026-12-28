// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { matchHotkey } from '../../hotkeys/match'
import { maximizeKeyApplies } from './maximize-key'

// 最大化当前格子的键（#2295）：在格子里按才算，输入框、输入法组字、菜单、对话框里不算（PR #2298 审查）。

/** 假的事件目标：tagName 与 closest 照 DOM 元素的样子，selector 命中 hits 里的哪一个就当作在那里面。 */
const target = (tagName: string, hits: readonly string[] = []) => ({
  tagName,
  isContentEditable: false,
  closest: (selector: string) => (selector.split(',').some((part) => hits.includes(part.trim())) ? {} : null),
})
const press = (over: Partial<Parameters<typeof maximizeKeyApplies>[0]> = {}) =>
  maximizeKeyApplies({ target: target('DIV') as unknown as EventTarget, defaultPrevented: false, ...over })

describe('最大化当前格子的键', () => {
  it('默认键是 Alt+Enter（macOS 上 ⌥ + Return），不再是被输入法占着的 Ctrl+Space', () => {
    const key = { key: 'Enter', code: 'Enter', shiftKey: false, ctrlKey: false, metaKey: false }
    for (const platform of ['windows', 'mac', 'linux'] as const)
      expect(matchHotkey({ ...key, altKey: true }, ['global'], platform)).toBe('workspace.maximizePane')
    expect(matchHotkey({ ...key, altKey: false }, ['global'], 'windows')).toBeNull()
    expect(
      matchHotkey(
        { key: ' ', code: 'Space', shiftKey: false, ctrlKey: true, metaKey: false, altKey: false },
        ['global'],
        'windows',
      ),
    ).toBeNull()
  })

  it('焦点在格子里（图表、表格、格子头部）时最大化', () => {
    expect(press()).toBe(true)
    expect(press({ target: target('CANVAS') as unknown as EventTarget })).toBe(true)
    expect(press({ target: null })).toBe(true)
  })

  it('文字输入框里、输入法组字时不最大化', () => {
    for (const tag of ['INPUT', 'TEXTAREA', 'SELECT'])
      expect(press({ target: target(tag) as unknown as EventTarget }), tag).toBe(false)
    const editable = { ...target('DIV'), isContentEditable: true }
    expect(press({ target: editable as unknown as EventTarget })).toBe(false)
    expect(press({ isComposing: true })).toBe(false)
  })

  it('菜单、对话框里和别处已经办过的不最大化', () => {
    expect(press({ target: target('BUTTON', ['[role="menu"]']) as unknown as EventTarget })).toBe(false)
    expect(press({ target: target('BUTTON', ['[role="dialog"]']) as unknown as EventTarget })).toBe(false)
    expect(press({ defaultPrevented: true })).toBe(false)
  })
})
