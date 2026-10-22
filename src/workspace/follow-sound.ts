// SPDX-License-Identifier: AGPL-3.0-only
import { setSoundSettings, type SoundSettings } from '../panels/kit/alert-sound'
import type { ConsoleController } from './store'

/** 提示音的总音量与静音跟着个人偏好走：先套一次，之后每次变了（包括别的标签页改的）再套。返回停止跟随的函数。 */
export function followSoundSettings(
  controller: ConsoleController,
  apply: (sound: SoundSettings) => void = setSoundSettings,
): () => void {
  let current = controller.store.state.prefs.sound
  apply(current)
  const subscription = controller.store.subscribe(() => {
    const next = controller.store.state.prefs.sound
    // 每次从存储读回来都是新对象：按值比，别的偏好变了不重复套。
    if (next.muted === current.muted && next.volume === current.volume) return
    current = next
    apply(next)
  })
  return () => subscription.unsubscribe()
}
