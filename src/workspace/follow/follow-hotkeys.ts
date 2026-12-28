// SPDX-License-Identifier: AGPL-3.0-only
import { sameBindings, setHotkeyBindings, type HotkeyBindings } from '../../hotkeys/bindings'
import type { ConsoleController } from '../store'

/** 改过的快捷键跟着个人偏好走（同显示时区的 followDisplayZone）：先套一次，之后每次变了（包括别的标签页改的）再套。返回停止跟随的函数。 */
export function followHotkeys(
  controller: ConsoleController,
  apply: (bindings: HotkeyBindings) => void = setHotkeyBindings,
): () => void {
  let current = controller.store.state.prefs.hotkeys
  apply(current)
  const subscription = controller.store.subscribe(() => {
    const next = controller.store.state.prefs.hotkeys
    if (sameBindings(next, current)) return
    current = next
    apply(next)
  })
  return () => subscription.unsubscribe()
}
