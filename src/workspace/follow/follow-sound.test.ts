// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { SoundSettings } from '../../panels/kit/alerts/alert-sound'
import type { SoundEventPrefs } from '../../panels/kit/alerts/sound-events'
import type { StoragePort } from '../model'
import { followSoundSettings } from './follow-sound'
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
      { muted: false, volume: 70, set: 'wood' },
      { muted: true, volume: 70, set: 'wood' },
      { muted: true, volume: 30, set: 'wood' },
    ])
    stop()
    controller.setSound({ muted: false })
    expect(applied).toHaveLength(3)
  })

  it('逐事件的开关与选音也跟着走（#744）：先套一次，改了再套，总音量变了不重复套事件', () => {
    const controller = createConsoleController(memory())
    const applied: SoundEventPrefs[] = []
    const stop = followSoundSettings(
      controller,
      () => {},
      (events) => applied.push(events),
    )
    controller.setSoundEvent('sourceDown', { on: false })
    controller.setSound({ volume: 30 })
    expect(applied.map((events) => events.sourceDown.on)).toEqual([true, false])
    stop()
  })
})
