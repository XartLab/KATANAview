// SPDX-License-Identifier: AGPL-3.0-only
import './workspace-scroll.css'

/** scroll 不冒泡。原生滚动条继续负责命中、拖拽与键盘，事件只让滑块短暂可见。 */
export function installWorkspaceScroll(doc: Document): () => void {
  const view = doc.defaultView
  if (!view || view.matchMedia('(forced-colors: active)').matches) return () => {}
  // 浮窗刚挂载时外链样式可能还没加载，动效令牌跟随创建它的工作台。
  const tokens = window.getComputedStyle(document.documentElement)
  const delay = Number.parseFloat(tokens.getPropertyValue('--dur-settle'))
  const duration = Number.parseFloat(tokens.getPropertyValue('--dur-exit'))
  const fades = new WeakMap<Element, Animation>()
  function reveal(event: Event) {
    const target = event.target === doc ? doc.scrollingElement : (event.target as Element)
    if (!target?.animate) return
    const fade = fades.get(target)
    if (fade && fade.playState === 'running') {
      fade.currentTime = 0
      return
    }
    fades.set(
      target,
      target.animate([{ '--kc-scroll-opacity': '1' }, { '--kc-scroll-opacity': '0' }], {
        delay,
        duration,
        fill: 'backwards',
      }),
    )
  }
  doc.addEventListener('scroll', reveal, true)
  return () => doc.removeEventListener('scroll', reveal, true)
}
