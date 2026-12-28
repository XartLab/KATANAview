// SPDX-License-Identifier: AGPL-3.0-only
import { setSoundSettings, type SoundSettings } from '../../panels/kit/alerts/alert-sound'
import {
  preloadEventSounds,
  sameSoundEvents,
  setSoundEvents,
  type SoundEventPrefs,
} from '../../panels/kit/alerts/sound-events'
import type { ConsoleController } from '../store'

/**
 * 提示音的总音量与静音、逐事件的开关与选音（#744）跟着个人偏好走：先套一次，之后每次变了（包括别的标签页改的）再套。
 * 返回停止跟随的函数。
 */
export function followSoundSettings(
  controller: ConsoleController,
  apply: (sound: SoundSettings) => void = setSoundSettings,
  applyEvents: (events: SoundEventPrefs) => void = setSoundEvents,
): () => void {
  let current = controller.store.state.prefs.sound
  let events = controller.store.state.prefs.soundEvents
  apply(current)
  applyEvents(events)
  preloadEventSounds()
  const subscription = controller.store.subscribe(() => {
    // 每次从存储读回来都是新对象：按值比，别的偏好变了不重复套。
    const nextEvents = controller.store.state.prefs.soundEvents
    if (!sameSoundEvents(nextEvents, events)) {
      events = nextEvents
      applyEvents(nextEvents)
      preloadEventSounds()
    }
    const next = controller.store.state.prefs.sound
    if (next.muted === current.muted && next.volume === current.volume && next.set === current.set) return
    current = next
    apply(next)
    preloadEventSounds()
  })
  return () => subscription.unsubscribe()
}
