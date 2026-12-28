// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HOTKEYS } from './hotkey-table'
import {
  hotkeyAria,
  hotkeyKeys,
  hotkeyText,
  isHotkey,
  keyParts,
  keysText,
  matchHotkey,
  type KeyEventLike,
} from './match'

// 键盘事件 ↔ 快捷键表，含 macOS 的映射（对齐表 11.24）。事件手写，不碰浏览器。

const event = (init: Partial<KeyEventLike>): KeyEventLike => ({
  key: '',
  code: '',
  shiftKey: false,
  altKey: false,
  ctrlKey: false,
  metaKey: false,
  ...init,
})
const letter = (value: string, init: Partial<KeyEventLike> = {}) =>
  event({ key: value, code: `Key${value.toUpperCase()}`, ...init })

describe('问 Agent（#786）：macOS 是 ⌘I，别处是 Ctrl+I', () => {
  it('Mac 上 ⌘I 才算，Ctrl+I 不算；别处反过来', () => {
    expect(matchHotkey(letter('i', { metaKey: true }), ['panel'], 'mac')).toBe('agent.ask')
    expect(matchHotkey(letter('i', { ctrlKey: true }), ['panel'], 'mac')).toBeNull()
    for (const platform of ['windows', 'linux'] as const) {
      expect(matchHotkey(letter('i', { ctrlKey: true }), ['panel'], platform)).toBe('agent.ask')
      expect(matchHotkey(letter('i', { metaKey: true }), ['panel'], platform)).toBeNull()
    }
  })

  it('范围是 panel：只查图表或表格的范围时不认它', () => {
    expect(matchHotkey(letter('i', { ctrlKey: true }), ['chart'], 'linux')).toBeNull()
    expect(matchHotkey(letter('i', { ctrlKey: true }), ['chart', 'panel'], 'linux')).toBe('agent.ask')
    expect(hotkeyText('agent.ask', 'mac')).toBe('⌘ I')
    expect(hotkeyText('agent.ask', 'linux')).toBe('Ctrl+I')
  })
})

describe('打开 Agent 会话（#2378）：全局的 Ctrl/⌘+J', () => {
  it('Mac 上 ⌘J、别处 Ctrl+J；只查全局范围就认，Alt+J（图上的另一个动作）不算', () => {
    expect(matchHotkey(letter('j', { metaKey: true }), ['global'], 'mac')).toBe('agent.open')
    expect(matchHotkey(letter('j', { ctrlKey: true }), ['global'], 'mac')).toBeNull()
    for (const platform of ['windows', 'linux'] as const)
      expect(matchHotkey(letter('j', { ctrlKey: true }), ['global'], platform)).toBe('agent.open')
    expect(matchHotkey(letter('j', { altKey: true }), ['global'], 'linux')).toBeNull()
    expect(hotkeyText('agent.open', 'mac')).toBe('⌘ J')
    expect(hotkeyText('agent.open', 'linux')).toBe('Ctrl+J')
  })
})

describe('Mod：macOS 是 ⌘，别处是 Ctrl', () => {
  it('截图 Mod+Shift+S：Mac 上按 ⌘⇧S 才算，Ctrl+Shift+S 不算', () => {
    expect(matchHotkey(letter('S', { metaKey: true, shiftKey: true }), ['chart'], 'mac')).toBe('chart.screenshot')
    expect(matchHotkey(letter('S', { ctrlKey: true, shiftKey: true }), ['chart'], 'mac')).toBeNull()
  })

  it('截图 Mod+Shift+S：Windows / Linux 上按 Ctrl+Shift+S，⌘ 不算', () => {
    for (const platform of ['windows', 'linux'] as const) {
      expect(matchHotkey(letter('S', { ctrlKey: true, shiftKey: true }), ['chart'], platform)).toBe('chart.screenshot')
      expect(matchHotkey(letter('S', { metaKey: true, shiftKey: true }), ['chart'], platform)).toBeNull()
    }
  })

  it('图表缩放 Mod+↑ ↓：Mac 上是 ⌘（Ctrl+↑ 是系统的调度中心）', () => {
    const up = (init: Partial<KeyEventLike>) => event({ key: 'ArrowUp', code: 'ArrowUp', ...init })
    expect(matchHotkey(up({ metaKey: true }), ['chart'], 'mac')).toBe('chart.zoomIn')
    expect(matchHotkey(up({ ctrlKey: true }), ['chart'], 'mac')).toBeNull()
    expect(matchHotkey(up({ ctrlKey: true }), ['chart'], 'windows')).toBe('chart.zoomIn')
  })

  it('隐藏全部 Mod+Alt+H：Mac 上 ⌘⌥H', () => {
    const hide = { key: '˙', code: 'KeyH', altKey: true } // Option+H 在 Mac 上组出 ˙
    expect(matchHotkey(event({ ...hide, metaKey: true }), ['chart'], 'mac')).toBe('chart.hideAll')
    expect(matchHotkey(event({ ...hide, ctrlKey: true }), ['chart'], 'mac')).toBeNull()
  })

  it('表格 Mod+C / S / R 与磁带 Mod+R：Mac 上都是 ⌘', () => {
    expect(matchHotkey(letter('c', { metaKey: true }), ['table'], 'mac')).toBe('table.copy')
    expect(matchHotkey(letter('c', { ctrlKey: true }), ['table'], 'mac')).toBeNull()
    expect(matchHotkey(letter('s', { metaKey: true }), ['table'], 'mac')).toBe('table.save')
    expect(matchHotkey(letter('r', { metaKey: true }), ['table'], 'mac')).toBe('table.resetColumns')
    expect(matchHotkey(letter('r', { metaKey: true }), ['tape'], 'mac')).toBe('tape.clear')
    expect(matchHotkey(letter('r', { ctrlKey: true }), ['tape'], 'windows')).toBe('tape.clear')
    // 热力图面板：Alt+H 开关热力、Alt+B 开关买一卖一（同样的键在图表范围里是别的动作）。
    expect(matchHotkey(letter('h', { altKey: true }), ['heatmap'], 'windows')).toBe('heatmap.toggleHeatmap')
    expect(matchHotkey(letter('b', { altKey: true }), ['heatmap'], 'windows')).toBe('heatmap.toggleBestPrices')
    expect(matchHotkey(letter('h', { altKey: true }), ['tape'], 'windows')).toBeNull()
  })

  it('工作区 Mod+1–9：Mac 上 ⌘1，Windows 上 Ctrl+1', () => {
    expect(matchHotkey(event({ key: '3', code: 'Digit3', metaKey: true }), ['global'], 'mac')).toBe(
      'workspace.switch.3',
    )
    expect(matchHotkey(event({ key: '3', code: 'Digit3', ctrlKey: true }), ['global'], 'mac')).toBeNull()
    expect(matchHotkey(event({ key: '3', code: 'Digit3', ctrlKey: true }), ['global'], 'windows')).toBe(
      'workspace.switch.3',
    )
  })

  it('Ctrl+Tab 是字面的 Ctrl：Mac 上也一样（浏览器切标签的习惯）', () => {
    const tab = { key: 'Tab', code: 'Tab', ctrlKey: true }
    expect(matchHotkey(event(tab), ['global'], 'mac')).toBe('workspace.next')
    expect(matchHotkey(event({ ...tab, shiftKey: true }), ['global'], 'mac')).toBe('workspace.previous')
    expect(matchHotkey(event({ ...tab, ctrlKey: false, metaKey: true }), ['global'], 'mac')).toBeNull()
  })
})

describe('按键匹配', () => {
  it('Mac 上 Option+字母组出别的字符时，按物理键认（Alt+A 的 key 是 å）', () => {
    expect(matchHotkey(event({ key: 'å', code: 'KeyA', altKey: true }), ['chart'], 'mac')).toBe('chart.addAlert')
  })

  it('修饰键要完全一致：Alt+R 重置视图，Alt+Shift+R 画矩形，Shift+R 都不是', () => {
    expect(matchHotkey(letter('r', { altKey: true }), ['chart'], 'windows')).toBe('chart.resetView')
    expect(matchHotkey(letter('R', { altKey: true, shiftKey: true }), ['chart'], 'windows')).toBe(
      'chart.draw.rectangle',
    )
    expect(matchHotkey(letter('R', { shiftKey: true }), ['chart'], 'windows')).toBeNull()
  })

  it('Ctrl+Alt+Q 重置时间坐标（Mac 上是 ⌘⌥Q），不抢 Alt+R 的重置图表视图', () => {
    const q = (init: Partial<KeyEventLike>) => letter('q', init)
    expect(matchHotkey(q({ ctrlKey: true, altKey: true }), ['chart'], 'windows')).toBe('chart.resetTimeScale')
    expect(matchHotkey(q({ metaKey: true, altKey: true }), ['chart'], 'mac')).toBe('chart.resetTimeScale')
    expect(matchHotkey(q({ ctrlKey: true, altKey: true }), ['chart'], 'mac')).toBeNull()
    expect(matchHotkey(q({ altKey: true }), ['chart'], 'windows')).toBeNull()
    expect(matchHotkey(q({ ctrlKey: true }), ['chart'], 'windows')).toBeNull()
  })

  it('方向键：← 一根，Alt+← 十根，Alt+Shift+→ 回到最新', () => {
    const arrow = (name: string, init: Partial<KeyEventLike> = {}) => event({ key: name, code: name, ...init })
    expect(matchHotkey(arrow('ArrowLeft'), ['chart'], 'windows')).toBe('chart.scrollLeft')
    expect(matchHotkey(arrow('ArrowLeft', { altKey: true }), ['chart'], 'windows')).toBe('chart.scrollLeftFar')
    expect(matchHotkey(arrow('ArrowRight', { altKey: true, shiftKey: true }), ['chart'], 'windows')).toBe(
      'chart.scrollToRealtime',
    )
    expect(matchHotkey(arrow('ArrowLeft', { shiftKey: true }), ['chart'], 'windows')).toBeNull()
  })

  it('Alt+数字切收藏周期，0 是第 10 个；裸数字不再是收藏键（留给「改周期」小框），带 Ctrl 的不算', () => {
    expect(matchHotkey(event({ key: '0', code: 'Digit0', altKey: true }), ['chart'], 'windows')).toBe(
      'chart.favorite.0',
    )
    expect(matchHotkey(event({ key: '5', code: 'Digit5', altKey: true }), ['chart'], 'windows')).toBe(
      'chart.favorite.5',
    )
    expect(matchHotkey(event({ key: '5', code: 'Digit5' }), ['chart'], 'windows')).toBeNull()
    expect(matchHotkey(event({ key: '5', code: 'Digit5', ctrlKey: true }), ['chart'], 'windows')).toBeNull()
    expect(
      matchHotkey(event({ key: '5', code: 'Digit5', altKey: true, ctrlKey: true }), ['chart'], 'windows'),
    ).toBeNull()
  })

  it('macOS 上 Option+数字组出别的字符（¡），仍按物理键认成收藏周期', () => {
    expect(matchHotkey(event({ key: '¡', code: 'Digit1', altKey: true }), ['chart'], 'mac')).toBe('chart.favorite.1')
  })

  it('/ 和 ?：字符本身带着 Shift，表里不用写', () => {
    expect(matchHotkey(event({ key: '/', code: 'Slash' }), ['chart'], 'windows')).toBe('chart.indicators')
    expect(matchHotkey(event({ key: '?', code: 'Slash', shiftKey: true }), ['chart'], 'windows')).toBe('chart.settings')
  })

  it('Ctrl+/ 是全局的快捷键列表（macOS 上 ⌘/），不被图上的裸 / 抢走，裸 / 也不触发它（#698）', () => {
    const slash = { key: '/', code: 'Slash' }
    expect(matchHotkey(event({ ...slash, ctrlKey: true }), ['global', 'chart'], 'windows')).toBe('app.shortcuts')
    expect(matchHotkey(event({ ...slash, metaKey: true }), ['global', 'chart'], 'mac')).toBe('app.shortcuts')
    expect(matchHotkey(event({ ...slash, ctrlKey: true }), ['chart'], 'windows')).toBeNull()
    expect(matchHotkey(event(slash), ['global', 'chart'], 'windows')).toBe('chart.indicators')
  })

  it('一个动作可以有几个键：自选移除是 Delete 或 Backspace，行菜单是 Shift+F10 或菜单键', () => {
    expect(matchHotkey(event({ key: 'Delete', code: 'Delete' }), ['watchlist'], 'windows')).toBe('watchlist.remove')
    expect(matchHotkey(event({ key: 'Backspace', code: 'Backspace' }), ['watchlist'], 'windows')).toBe(
      'watchlist.remove',
    )
    expect(matchHotkey(event({ key: 'F10', code: 'F10', shiftKey: true }), ['watchlist'], 'windows')).toBe(
      'watchlist.contextMenu',
    )
    expect(matchHotkey(event({ key: 'ContextMenu', code: 'ContextMenu' }), ['table'], 'windows')).toBe(
      'table.contextMenu',
    )
  })

  it('只在给定的范围里找：表格的 Ctrl+S 在图表里不是动作', () => {
    expect(matchHotkey(letter('s', { ctrlKey: true }), ['chart'], 'windows')).toBeNull()
    expect(isHotkey(letter('s', { ctrlKey: true }), 'table.save', 'windows')).toBe(true)
  })

  it('同一个 Ctrl+C，在图表里是复制绘图，在表格里是复制所选行', () => {
    expect(matchHotkey(letter('c', { ctrlKey: true }), ['chart'], 'windows')).toBe('chart.copyDrawing')
    expect(matchHotkey(letter('c', { ctrlKey: true }), ['table'], 'windows')).toBe('table.copy')
  })

  it('表里每个动作的每个默认键，在它自己的范围里都能认出自己（Windows 与 Mac）', () => {
    const typed = (keys: string, platform: 'mac' | 'windows') => {
      const parts = keys.split('+')
      const name = parts.at(-1)!
      const isLetter = /^[A-Z]$/.test(name)
      const mod = parts.includes('Mod')
      return event({
        key: isLetter ? (parts.includes('Alt') && platform === 'mac' ? '¬' : name.toLowerCase()) : name,
        code: isLetter ? `Key${name}` : /^\d$/.test(name) ? `Digit${name}` : name,
        shiftKey: parts.includes('Shift') || name === '?',
        altKey: parts.includes('Alt'),
        ctrlKey: parts.includes('Ctrl') || (mod && platform === 'windows'),
        metaKey: mod && platform === 'mac',
      })
    }
    for (const platform of ['mac', 'windows'] as const)
      for (const def of HOTKEYS)
        for (const keys of def.keys)
          expect(matchHotkey(typed(keys, platform), [def.scope], platform), `${platform} ${def.id} ${keys}`).toBe(
            def.id,
          )
  })
})

describe('显示', () => {
  it('Mac 上用 ⌘ ⇧ ⌥ 符号，别处写 Ctrl / Shift / Alt', () => {
    expect(keyParts('Mod+Shift+S', 'mac')).toEqual(['⇧', '⌘', 'S'])
    expect(keyParts('Mod+Shift+S', 'windows')).toEqual(['Ctrl', 'Shift', 'S'])
    expect(keyParts('Alt+Shift+H', 'windows')).toEqual(['Alt', 'Shift', 'H'])
  })

  it('按键名保持原样：Delete、F10', () => {
    expect(keyParts('Delete', 'windows')).toEqual(['Delete'])
    expect(keyParts('Shift+F10', 'windows')).toEqual(['Shift', 'F10'])
  })

  it('提示文字：动作的默认键写成 Ctrl+R / ⌘ R', () => {
    expect(hotkeyText('tape.clear', 'windows')).toBe('Ctrl+R')
    expect(hotkeyText('tape.clear', 'mac')).toBe('⌘ R')
    expect(keysText('Alt+G', 'windows')).toBe('Alt+G')
  })

  it('hotkeyKeys 是表里的第一个默认键', () => {
    expect(hotkeyKeys('chart.screenshot')).toBe('Mod+Shift+S')
    expect(hotkeyKeys('watchlist.remove')).toBe('Delete')
  })

  it('aria-keyshortcuts 的值：Mod 换成这个平台真按的修饰键，几个键空格隔开（工作区教程卡片用，#2290）', () => {
    expect(hotkeyAria('chart.screenshot', 'mac')).toBe('Shift+Meta+S')
    expect(hotkeyAria('chart.screenshot', 'windows')).toBe('Control+Shift+S')
    expect(hotkeyAria('chart.redo', 'linux')).toBe('Control+Y Control+Shift+Z')
    expect(hotkeyAria('workspaceTour.focus', 'mac')).toBe('F6')
    for (const platform of ['mac', 'windows', 'linux'] as const)
      expect(hotkeyAria('chart.redo', platform)).not.toContain('Mod')
  })
})

describe('焦点在文字输入框里：编辑用的键归输入框（盘口数量框里 Ctrl+A 曾被「价位合并：自动」吃掉，100 打成 100200）', () => {
  const input = { tagName: 'INPUT' } as unknown as EventTarget
  const button = { tagName: 'BUTTON', closest: () => null } as unknown as EventTarget
  const scopes = [...new Set(HOTKEYS.map((def) => def.scope))]
  const found = (key: KeyEventLike, platform: 'mac' | 'windows') =>
    scopes.map((scope) => matchHotkey(key, [scope], platform)).filter((id) => id !== null)

  it('全选、复制、剪切、粘贴、撤销重做：任何范围都不认', () => {
    for (const key of ['a', 'c', 'x', 'v', 'z', 'y']) {
      expect(found({ ...letter(key, { ctrlKey: true }), target: input }, 'windows')).toEqual([])
      expect(found({ ...letter(key, { metaKey: true }), target: input }, 'mac')).toEqual([])
    }
  })

  it('打字和移光标、删字：任何范围都不认', () => {
    const typed = [letter('r'), letter('c'), letter('C', { shiftKey: true }), event({ key: '-' }), event({ key: '=' })]
    const moves = ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Backspace', 'Delete'].map((key) => event({ key }))
    for (const key of [...typed, ...moves]) expect(found({ ...key, target: input }, 'windows')).toEqual([])
    const word = event({ key: 'ArrowLeft', code: 'ArrowLeft', altKey: true })
    expect(found({ ...word, target: input }, 'mac')).toEqual([])
  })

  it('焦点不在输入框里照旧；输入框里不是编辑用的组合键也照旧', () => {
    const all = letter('a', { ctrlKey: true })
    expect(matchHotkey({ ...all, target: button }, ['dom'], 'windows')).toBe('dom.autoScale')
    expect(matchHotkey({ ...letter('j', { ctrlKey: true }), target: input }, ['global'], 'windows')).toBe('agent.open')
    expect(matchHotkey({ ...letter('r', { altKey: true }), target: input }, ['dom'], 'windows')).toBe(
      'dom.resetProfile',
    )
  })
})
