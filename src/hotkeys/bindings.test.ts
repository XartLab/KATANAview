// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import {
  bindHotkey,
  decodeHotkeyBindings,
  hotkeyConflicts,
  keysOf,
  setHotkeyBindings,
  type HotkeyBindings,
} from './bindings'
import { hotkeyKeys, matchHotkey, recordedHotkey, type KeyEventLike } from './match'

// 用户改键（#239）：改过的键怎么存、怎么读、撞车怎么判，录到的键怎么改成表里的写法。

const event = (init: Partial<KeyEventLike>): KeyEventLike => ({
  key: '',
  code: '',
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...init,
})

afterEach(() => setHotkeyBindings({}))

describe('改过的键', () => {
  it('没改过用表里的默认键，改过的用改过的，清除了就没有键', () => {
    expect(keysOf('chart.resetView', {})).toEqual(['Alt+R'])
    expect(keysOf('chart.resetView', { 'chart.resetView': ['Alt+Y'] })).toEqual(['Alt+Y'])
    expect(keysOf('chart.resetView', { 'chart.resetView': [] })).toEqual([])
  })

  it('改成跟默认一样或恢复默认，存档里不留这一项', () => {
    const changed = bindHotkey({}, 'chart.resetView', ['Alt+Y'])
    expect(changed).toEqual({ 'chart.resetView': ['Alt+Y'] })
    expect(bindHotkey(changed, 'chart.resetView', null)).toEqual({})
    expect(bindHotkey(changed, 'chart.resetView', ['Alt+R'])).toEqual({})
    expect(bindHotkey({}, 'chart.resetView', [])).toEqual({ 'chart.resetView': [] })
  })

  it('存档只留认得的动作和键', () => {
    expect(
      decodeHotkeyBindings({
        'chart.resetView': ['Alt+Y', 'bogus+++', 3],
        'no.such.action': ['Alt+Q'],
        'chart.goToDate': 'Alt+G',
      }),
    ).toEqual({ 'chart.resetView': ['Alt+Y'] })
    expect(decodeHotkeyBindings(null)).toEqual({})
    expect(decodeHotkeyBindings(['Alt+Y'])).toEqual({})
  })

  it('按键匹配和菜单上标的键都读改过的：新键生效，旧键不再生效', () => {
    setHotkeyBindings({ 'chart.resetView': ['Alt+Y'] })
    const alt = (key: string) => event({ key, code: `Key${key.toUpperCase()}`, altKey: true })
    expect(matchHotkey(alt('y'), ['chart'], 'windows')).toBe('chart.resetView')
    expect(matchHotkey(alt('r'), ['chart'], 'windows')).toBeNull()
    expect(hotkeyKeys('chart.resetView')).toBe('Alt+Y')
  })
})

describe('撞车', () => {
  it('同一范围里撞了报出来，不含它自己', () => {
    expect(hotkeyConflicts('chart.resetView', ['Alt+G']).map((def) => def.id)).toEqual(['chart.goToDate'])
    expect(hotkeyConflicts('chart.resetView', ['Alt+R'])).toEqual([])
    // 市场深度的恢复、重置轮廓（#738）跟面板里已有的键与全局键都不撞。
    expect(hotkeyConflicts('dom.restoreTrades', ['R'])).toEqual([])
    expect(hotkeyConflicts('dom.resetProfile', ['Alt+R'])).toEqual([])
  })

  it('不同的面板范围可以用同一个键；全局的键跟哪个范围都算撞', () => {
    expect(hotkeyConflicts('tape.clear', ['Mod+C'])).toEqual([])
    expect(hotkeyConflicts('chart.resetView', ['Mod+1']).map((def) => def.id)).toEqual(['workspace.switch.1'])
    expect(hotkeyConflicts('workspace.next', ['Alt+R']).map((def) => def.id)).toEqual([
      'chart.resetView',
      'dom.resetProfile',
    ])
  })

  it('「当前聚焦的面板」的键在每一类面板里都起作用：改成图表、表格已有的键就撞', () => {
    expect(hotkeyConflicts('agent.ask', ['Mod+C']).map((def) => def.id)).toEqual(['chart.copyDrawing', 'table.copy'])
    expect(hotkeyConflicts('chart.resetView', ['Mod+I']).map((def) => def.id)).toEqual(['agent.ask'])
    expect(hotkeyConflicts('agent.ask', ['Mod+I'])).toEqual([])
  })

  it('按改过的键算：别人的键改走了就不撞，改来的就撞', () => {
    const bindings: HotkeyBindings = { 'chart.goToDate': ['Alt+Y'] }
    expect(hotkeyConflicts('chart.resetView', ['Alt+G'], bindings)).toEqual([])
    expect(hotkeyConflicts('chart.resetView', ['Alt+Y'], bindings).map((def) => def.id)).toEqual(['chart.goToDate'])
  })

  it('任何一个平台上相等就算撞：Ctrl+C 跟 Mod+C 在 Windows 上是同一个键', () => {
    expect(hotkeyConflicts('table.save', ['Control+C']).map((def) => def.id)).toEqual(['table.copy'])
  })
})

describe('录到的键改成表里的写法', () => {
  it('macOS 上 Option 组出的怪字符回退成键帽上的字母', () => {
    expect(recordedHotkey('Alt+˙', { code: 'KeyH' }, 'mac')).toBe('Alt+H')
    expect(recordedHotkey('Mod+Alt+˙', { code: 'KeyH' }, 'mac')).toBe('Mod+Alt+H')
  })

  it('符号本身带着 Shift 的去掉 Shift', () => {
    expect(recordedHotkey('Shift+?', { code: 'Slash' }, 'windows')).toBe('?')
  })

  it('普通字母、方向键原样', () => {
    expect(recordedHotkey('Mod+Shift+S', { code: 'KeyS' }, 'windows')).toBe('Mod+Shift+S')
    expect(recordedHotkey('Alt+ArrowLeft', { code: 'ArrowLeft' }, 'windows')).toBe('Alt+ArrowLeft')
  })
})
