// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { SoundSettings } from '../panels/kit/alert-sound'
import type { StoragePort } from './model'
import { followSoundSettings } from './follow-sound'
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

describe('提示音跟着个人偏好走', () => {
  it('先套一次；静音、改音量、别的标签页改的都跟上；别的偏好变了不重复套；停了就不再跟', () => {
    const storage = memory()
    const controller = createConsoleController(storage)
    const applied: SoundSettings[] = []
    const stop = followSoundSettings(controller, (sound) => applied.push(sound))
    controller.setSound({ muted: true })
    controller.setConnection('service:sim', true)
    createConsoleController(storage).setSound({ volume: 30 })
    controller.receivePrefs()
    expect(applied).toEqual([
      { muted: false, volume: 70 },
      { muted: true, volume: 70 },
      { muted: true, volume: 30 },
    ])
    stop()
    controller.setSound({ muted: false })
    expect(applied).toHaveLength(3)
  })
})
