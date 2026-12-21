// SPDX-License-Identifier: AGPL-3.0-only
import { setDisplayZone } from '../../time/current'
import type { DisplayZone } from '../../time/zone'
import type { ConsoleController } from '../store'

/** 显示时区跟着个人偏好走（同提示音的 followSoundSettings）：先套一次，之后每次变了（包括别的标签页改的）再套。返回停止跟随的函数。 */
export function followDisplayZone(
  controller: ConsoleController,
  apply: (zone: DisplayZone) => void = setDisplayZone,
): () => void {
  let current = controller.store.state.prefs.displayZone
  apply(current)
  const subscription = controller.store.subscribe(() => {
    const next = controller.store.state.prefs.displayZone
    if (next === current) return
    current = next
    apply(next)
  })
  return () => subscription.unsubscribe()
}
