// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Appearance } from '../styles/appearance'
import type { StoragePort } from './model'
import { followAppearance } from './follow-appearance'
import { createConsoleController } from './store'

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
    controller.setAppearance({ theme: 'graphite' })
    controller.setAppearance({ reduceTransparency: true })
    controller.setConnection('service:sim', true)
    createConsoleController(storage).setAppearance({ theme: 'console' })
    controller.receivePrefs()
    media.matches = true
    listener?.()
    expect(applied).toEqual([
      [{ theme: 'console', reduceTransparency: false }, false],
      [{ theme: 'graphite', reduceTransparency: false }, false],
      [{ theme: 'graphite', reduceTransparency: true }, false],
      [{ theme: 'console', reduceTransparency: true }, false],
      [{ theme: 'console', reduceTransparency: true }, true],
    ])
    stop()
    controller.setAppearance({ theme: 'graphite' })
    expect(applied).toHaveLength(5)
    expect(listener).toBeUndefined()
  })

  it('存储里不认识的主题回到默认，开关只认 true', () => {
    const storage = memory()
    storage.setItem(
      'katana.console.prefs.v1',
      JSON.stringify({ appearance: { theme: 'neon', reduceTransparency: 'yes' } }),
    )
    expect(createConsoleController(storage).store.state.prefs.appearance).toEqual({
      theme: 'console',
      reduceTransparency: false,
    })
  })
})
