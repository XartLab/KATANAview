// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_APPEARANCE } from '../../styles/appearance'
import { describe, expect, it } from 'vite-plus/test'
import type { Appearance } from '../../styles/appearance'
import type { StoragePort } from '../model'
import { followAppearance } from './follow-appearance'
import { createConsoleController } from '../store'

const memory = (): StoragePort => {
  const data = new Map<string, string>()
  return {
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => {
      data.set(key, value)
    },
  }
}

describe('外观跟着个人偏好走', () => {
  it('先套一次；换主题、开减少透明度、别的标签页改的、系统的偏好变了都跟上；别的偏好变了不重复套；停了就不再跟', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: [Appearance, boolean][] = []
    const root = {} as HTMLElement
    let listener: (() => void) | undefined
    const media = {
      matches: false,
      addEventListener: (_type: string, fn: EventListenerOrEventListenerObject) => void (listener = fn as () => void),
      removeEventListener: () => void (listener = undefined),
    }
    const stop = followAppearance(controller, root, media, (_root, appearance, os) => applied.push([appearance, os]))
    controller.setAppearance({ theme: 'console' })
    controller.setAppearance({ reduceTransparency: true, palette: null })
    controller.setAppearance({ updownChoice: 'cn' })
    controller.setConnection('service:sim', true)
    createConsoleController(storage).setAppearance({ theme: 'graphite' })
    controller.receivePrefs()
    media.matches = true
    listener?.()
    expect(applied).toEqual([
      [{ ...DEFAULT_APPEARANCE, theme: 'graphite', updownChoice: 'auto', reduceTransparency: false }, false],
      [{ ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'auto', reduceTransparency: false }, false],
      [{ ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'auto', reduceTransparency: true }, false],
      [{ ...DEFAULT_APPEARANCE, theme: 'console', updownChoice: 'cn', reduceTransparency: true }, false],
      [{ ...DEFAULT_APPEARANCE, theme: 'graphite', updownChoice: 'cn', reduceTransparency: true }, false],
      [{ ...DEFAULT_APPEARANCE, theme: 'graphite', updownChoice: 'cn', reduceTransparency: true }, true],
    ])
    stop()
    controller.setAppearance({ theme: 'console' })
    expect(applied).toHaveLength(6)
    expect(listener).toBeUndefined()
  })

  it('存储里不认识的主题回到默认，开关只认 true', () => {
    const storage = memory()
    storage.setItem(
      'katana.console.prefs.v1',
      JSON.stringify({ appearance: { theme: 'neon', updownChoice: 'jp', reduceTransparency: 'yes' } }),
    )
    expect(createConsoleController(storage).store.state.prefs.appearance).toEqual({
      ...DEFAULT_APPEARANCE,
      theme: 'graphite',
      updownChoice: 'auto',
      reduceTransparency: false,
      palette: null,
    })
  })

  it('涨跌颜色存进个人偏好，重开（新控制器读同一份存储）还在；老存档没有这一项就是跟市场', () => {
    const storage = memory()
    createConsoleController(storage).setAppearance({ updownChoice: 'cn' })
    expect(createConsoleController(storage).store.state.prefs.appearance.updownChoice).toBe('cn')
    const old = memory()
    old.setItem('katana.console.prefs.v1', JSON.stringify({ appearance: { theme: 'graphite' } }))
    expect(createConsoleController(old).store.state.prefs.appearance).toEqual({
      ...DEFAULT_APPEARANCE,
      theme: 'graphite',
      updownChoice: 'auto',
      reduceTransparency: false,
      palette: null,
    })
  })
  it('以前的存档不管选没选过都写着 intl：当没选过，cn 一定是选的，照用', () => {
    const load = (updown: string) => {
      const storage = memory()
      storage.setItem('katana.console.prefs.v1', JSON.stringify({ appearance: { theme: 'graphite', updown } }))
      return createConsoleController(storage).store.state.prefs.appearance.updownChoice
    }
    expect(load('intl')).toBe('auto')
    expect(load('cn')).toBe('cn')
  })
})
