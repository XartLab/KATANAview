// SPDX-License-Identifier: AGPL-3.0-only
import { applyAppearance, sameAppearance, type Appearance } from '../../styles/appearance'
import type { ConsoleController } from '../store'

const OS_REDUCED = '(prefers-reduced-transparency: reduce)'

/**
 * 外观（主题、减少透明度）跟着个人偏好走：先套一次（在第一次渲染之前，不闪 Console），之后每次变了（包括别的标签页改的）再套；
 * 系统的 prefers-reduced-transparency 变了也跟。返回停止跟随的函数。
 */
export function followAppearance(
  controller: ConsoleController,
  root: HTMLElement = document.documentElement,
  media: Pick<MediaQueryList, 'matches' | 'addEventListener' | 'removeEventListener'> | null = typeof matchMedia ===
  'function'
    ? matchMedia(OS_REDUCED)
    : null,
  apply: (root: HTMLElement, appearance: Appearance, osReduces: boolean) => void = applyAppearance,
): () => void {
  let current = controller.store.state.prefs.appearance
  const run = () => apply(root, current, media?.matches === true)
  run()
  const subscription = controller.store.subscribe(() => {
    const next = controller.store.state.prefs.appearance
    // 每次从存储读回来都是新对象：按值比，别的偏好变了不重复套。
    if (sameAppearance(next, current)) return
    current = next
    run()
  })
  media?.addEventListener('change', run)
  return () => {
    subscription.unsubscribe()
    media?.removeEventListener('change', run)
  }
}
