// SPDX-License-Identifier: AGPL-3.0-only
import { agentReady, postDraft } from '../../panels/kit/ask-agent'
import type { ConsoleController } from '../store'
import { DRAG_START_PX } from './pane-drop'
import type { DragStore } from './pane-drag'

const CAPTURE = { capture: true } as const

export function trackChatRefDrag(
  down: PointerEvent,
  host: HTMLElement,
  controller: ConsoleController,
  store: DragStore,
  label: string,
  payload: string,
  connect: () => void,
) {
  const previous = controller.chat.state
  const side = down.clientX < window.innerWidth / 2 ? 'right' : 'left'
  let started = false
  let stopped = false

  const stop = (accepted = false) => {
    if (stopped) return
    stopped = true
    window.removeEventListener('blur', cancel)
    if (started) {
      store.setState(() => null)
      controller.chat.setState((current) =>
        accepted
          ? { ...current, dragging: false }
          : { ...current, position: previous.position, dragging: false, visible: previous.visible },
      )
    }
    window.removeEventListener('pointermove', onMove, true)
    window.removeEventListener('pointerup', onUp, true)
    window.removeEventListener('pointercancel', onCancel, true)
    window.removeEventListener('keydown', onKey, true)
    document.documentElement.classList.remove('is-pane-dragging')
    if (host.hasPointerCapture(down.pointerId)) host.releasePointerCapture(down.pointerId)
    if (started) {
      window.addEventListener('click', swallowClick, CAPTURE)
      window.addEventListener('pointerdown', releaseClick, CAPTURE)
    }
  }

  const swallowClick = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    releaseClick()
  }
  const releaseClick = () => {
    window.removeEventListener('click', swallowClick, CAPTURE)
    window.removeEventListener('pointerdown', releaseClick, CAPTURE)
  }

  function cancel() {
    stop()
  }
  function onMove(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return
    if (!started) {
      if (Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY) < DRAG_START_PX) return
      if (!agentReady(controller)) {
        stop()
        connect()
        return
      }
      started = true
      host.setPointerCapture(down.pointerId)
      document.documentElement.classList.add('is-pane-dragging')
      controller.openChat(side)
    }
    store.setState(() => ({ label, x: event.clientX, y: event.clientY, target: null }))
  }
  function onUp(event: PointerEvent) {
    if (event.pointerId !== down.pointerId) return
    const { clientX: x, clientY: y } = event
    const target =
      started &&
      document.elementFromPoint(x, y)?.closest('.kc-chat-float .kc-chat-composer, .kc-chat-float [data-chat-loading]')
    const { widget, visible } = controller.chat.state
    if (!target || !widget || !visible) {
      stop()
      return
    }
    stop(true)
    postDraft(widget.id, payload, null, { x, y })
  }
  function onCancel(event: PointerEvent) {
    if (event.pointerId === down.pointerId) stop()
  }

  function onKey(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !started) return
    event.preventDefault()
    event.stopImmediatePropagation()
    stop()
  }

  window.addEventListener('pointermove', onMove, true)
  window.addEventListener('pointerup', onUp, true)
  window.addEventListener('pointercancel', onCancel, true)
  window.addEventListener('keydown', onKey, true)
  window.addEventListener('blur', cancel)
  return cancel
}
