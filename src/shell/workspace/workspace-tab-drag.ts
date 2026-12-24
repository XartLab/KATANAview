// SPDX-License-Identifier: AGPL-3.0-only
import { DRAG_START_PX } from '../../workspace/pane/pane-drop'
import type { ConsoleController } from '../../workspace/store'

export function installTabDrag(strip: HTMLElement, controller: ConsoleController) {
  let cancel: (() => void) | undefined
  let swallow = false
  function click(event: MouseEvent) {
    if (!swallow || !event.detail) return
    swallow = false
    event.preventDefault()
    event.stopPropagation()
  }
  function down(event: PointerEvent) {
    if (event.button !== 0 || !event.isPrimary || !(event.target instanceof Element)) return
    cancel?.()
    swallow = false
    const tab = event.target.closest<HTMLElement>('[data-workspace-tab]')
    if (!tab || event.target.closest('input')) return
    const tabs = Array.from(strip.querySelectorAll<HTMLElement>('[data-workspace-tab]'))
    const from = tabs.indexOf(tab)
    const origin = strip.scrollLeft
    const rects = tabs.map((el) => el.getBoundingClientRect())
    const bounds = strip.getBoundingClientRect()
    const maxScroll = strip.scrollWidth - strip.clientWidth
    const gap = Number.parseFloat(getComputedStyle(strip).columnGap) || 0
    const width = rects[from]!.width
    let target = from
    let x = event.clientX
    let frame = 0
    let dragging = false
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    function paint() {
      const dx = Math.max(
        rects[0]!.left - rects[from]!.left,
        Math.min(rects[tabs.length - 1]!.right - rects[from]!.right, x - event.clientX + strip.scrollLeft - origin),
      )
      // 按下时相邻槽位的中点决定换位，首尾也能在触到边界之前让位。
      target = rects.filter((r, i) => {
        if (i === from) return false
        const midpoint = r.left + r.width / 2
        return midpoint < (i < from ? rects[from]!.left : rects[from]!.right) + dx
      }).length
      tabs.forEach((el, i) => {
        const shift =
          i === from ? dx : i > from && i <= target ? -width - gap : i < from && i >= target ? width + gap : 0
        el.style.transform = `translateX(${shift}px)`
      })
    }
    function pan() {
      frame = 0
      const before = strip.scrollLeft
      const edge = bounds.height / 2
      const step = Math.min(0, x - bounds.left - edge) + Math.max(0, x - bounds.right + edge)
      if (!step) return
      strip.scrollLeft = Math.min(maxScroll, before + Math.max(-edge, Math.min(edge, step)))
      if (strip.scrollLeft === before) return
      paint()
      frame = requestAnimationFrame(pan)
    }
    const stop = () => {
      listeners.abort()
      cancelAnimationFrame(frame)
      cancel = undefined
      if (!dragging) return
      swallow = true
      tab.releasePointerCapture(event.pointerId)
      strip.classList.remove('is-reordering')
      tab.classList.remove('is-dragging')
      for (const el of tabs) el.style.removeProperty('transform')
    }
    cancel = stop
    window.addEventListener(
      'pointermove',
      (move) => {
        if (move.pointerId !== event.pointerId) return
        x = move.clientX
        if (!dragging) {
          if (Math.abs(x - event.clientX) < DRAG_START_PX) return
          dragging = true
          tab.setPointerCapture(event.pointerId)
          strip.classList.add('is-reordering')
          tab.classList.add('is-dragging')
        }
        paint()
        if (!frame) frame = requestAnimationFrame(pan)
      },
      options,
    )
    window.addEventListener(
      'pointerup',
      (up) => {
        if (up.pointerId !== event.pointerId) return
        stop()
        if (dragging && target !== from)
          controller.reorderWorkspaceTabs(tab.dataset.workspaceTab!, tabs[target]!.dataset.workspaceTab!)
      },
      options,
    )
    window.addEventListener(
      'keydown',
      (key) => {
        if (key.key === 'Escape') stop()
      },
      options,
    )
    window.addEventListener('pointercancel', stop, options)
    window.addEventListener('blur', stop, { signal: listeners.signal })
  }
  strip.addEventListener('pointerdown', down, true)
  strip.addEventListener('click', click, true)
  return () => {
    cancel?.()
    strip.removeEventListener('pointerdown', down, true)
    strip.removeEventListener('click', click, true)
  }
}
