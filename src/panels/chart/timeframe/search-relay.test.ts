// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { relayKey, startRelay, type Relay } from './search-relay'

const press = (relay: Relay, ...keys: string[]) =>
  keys.reduce((state, key) => {
    const shift = key.length === 1 && key !== key.toLowerCase()
    return relayKey(state, { key, shiftKey: shift, altKey: false, ctrlKey: false, metaKey: false }).relay
  }, relay)

describe('转搜索后、搜索框拿到焦点前到的键：按顺序攒着', () => {
  it('600519 再回车：字攒成 600519，回车记下来（不吞掉）', () => {
    const relay = press(startRelay('6'), '0', '0', '5', '1', '9', 'Enter')
    expect(relay).toEqual({ text: '600519', submit: true, cancelled: false, after: [] })
  })

  it('回车以后又敲了字：回车作废，等字敲完再按', () => {
    expect(press(startRelay('6005'), 'Enter', '1').submit).toBe(false)
  })

  it('04 → Esc → 5：Esc 清空并取消；取消以后到的键不丢，原样记下，等搜索关掉后照「重新开始敲」处理', () => {
    const cancelled = press(startRelay('04'), 'Escape')
    expect(cancelled).toEqual({ text: '', submit: false, cancelled: true, after: [] })
    const later = press(cancelled, '5', '6', 'Enter')
    expect(later.text).toBe('')
    expect(later.after.map((item) => item.key)).toEqual(['5', '6', 'Enter'])
  })

  it('Backspace 去掉最后一个字', () => {
    expect(press(startRelay('0021'), 'Backspace').text).toBe('002')
  })

  it('Shift+B / Shift+S：不当文字，也不放行去下单（吞掉）', () => {
    for (const key of ['B', 'S']) {
      const step = relayKey(startRelay('600'), { key, shiftKey: true, altKey: false, ctrlKey: false, metaKey: false })
      expect(step.relay.text).toBe('600')
      expect(step.swallow).toBe(true)
    }
  })

  it('单独按下 Shift 这类修饰键不吞（后面的组合键才算）', () => {
    const step = relayKey(startRelay('6'), {
      key: 'Shift',
      shiftKey: true,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
    })
    expect(step.swallow).toBe(false)
  })

  it('别的键（带 Ctrl 的、方向键）：丢弃，不落到图上', () => {
    const ctrl = relayKey(startRelay('6'), { key: 'z', shiftKey: false, altKey: false, ctrlKey: true, metaKey: false })
    expect(ctrl).toEqual({ relay: startRelay('6'), swallow: true })
    const arrow = relayKey(startRelay('6'), {
      key: 'ArrowLeft',
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
    })
    expect(arrow.swallow).toBe(true)
  })
})
