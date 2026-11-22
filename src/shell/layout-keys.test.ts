// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { layoutKeyStep } from './layout-keys'

// 布局撤销的键按焦点分（#2278）：图表里留给图表，输入框、菜单、对话框里不拦，别处撤布局。

/** 假的事件目标：closest 的选择器里有 hits 里写的片段时算命中。 */
const target = (hits: string[] = [], tagName = 'DIV') => ({
  tagName,
  closest: (selector: string) => (hits.some((hit) => selector.includes(hit)) ? {} : null),
})
const key = (
  init: Partial<{ key: string; code: string; ctrlKey: boolean; shiftKey: boolean; metaKey: boolean }>,
  on: unknown = target(),
  defaultPrevented = false,
) => ({
  key: 'z',
  code: 'KeyZ',
  ctrlKey: false,
  shiftKey: false,
  altKey: false,
  metaKey: false,
  ...init,
  target: on as EventTarget,
  defaultPrevented,
})

describe('布局撤销的键', () => {
  it('焦点在别处：Ctrl+Z 撤销，Ctrl+Y、Ctrl+Shift+Z 重做', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }), 'windows')).toBe('undo')
    expect(layoutKeyStep(key({ ctrlKey: true, key: 'y', code: 'KeyY' }), 'windows')).toBe('redo')
    expect(layoutKeyStep(key({ ctrlKey: true, shiftKey: true, key: 'Z' }), 'windows')).toBe('redo')
    expect(layoutKeyStep(key({ metaKey: true }), 'mac')).toBe('undo')
  })

  it('焦点在图表、菜单、对话框、输入框里，或别处已经办过：不归布局', () => {
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['.kc-chart'])), 'windows')).toBeNull()
    // 图表工具栏在格子标题栏里、不在 .kc-chart 里面：按格子里有没有图表算（#2283 审查）
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['.kc-pane:has(.kc-chart)'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['[role="dialog"]'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(['[role="menu"]'])), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target([], 'INPUT')), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true }, target(), true), 'windows')).toBeNull()
  })

  it('不是撤销的键不管', () => {
    expect(layoutKeyStep(key({}), 'windows')).toBeNull()
    expect(layoutKeyStep(key({ ctrlKey: true, key: 'k', code: 'KeyK' }), 'windows')).toBeNull()
  })
})
