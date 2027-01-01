// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { History, MessagesSquare, SquarePen, X } from 'lucide-react'
import { lazy, Suspense, useLayoutEffect, useRef, type PointerEvent } from 'react'
import { hotkeyAria } from '../hotkeys/match'
import { focusAgentInput } from '../panels/kit/ask-agent'
import type { ShellDialog } from '../panels/kit/types'
import { IconButton } from '../ui/IconButton'
import { PanelBoundary } from '../workspace/pane/PanelBoundary'
import type { ConsoleController } from '../workspace/store'

const Body = lazy(() =>
  import('../panels/alice-session/AliceSessionBody').then((m) => ({ default: m.AliceSessionBody })),
)

export function ChatWindow({
  controller,
  workspaceId,
  openDialog,
}: {
  controller: ConsoleController
  workspaceId: string
  openDialog: (dialog: ShellDialog) => void
}) {
  const { t } = useLingui()
  const { widget, visible, position, dragging } = useSelector(controller.chat, (state) => state)
  const root = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const start = useRef<{ id: number; x: number; y: number } | null>(null)
  const history = widget?.config.settings.view === 'history'
  useLayoutEffect(() => {
    if (!visible) {
      if (opener.current?.isConnected && document.activeElement === document.body)
        opener.current.focus({ preventScroll: true })
      opener.current = null
      return
    }
    if (
      !opener.current &&
      document.activeElement instanceof HTMLElement &&
      !root.current?.contains(document.activeElement)
    )
      opener.current = document.activeElement
    if (!history && !dragging && root.current) focusAgentInput(20, root.current)
  }, [visible, dragging, history])
  if (!widget) return null
  const dispatch = (action: Parameters<typeof controller.panelAction>[1]) => controller.panelAction(widget.id, action)
  const set = (key: string, value: string) => dispatch({ type: 'set', key, value })
  const move = (event: PointerEvent<HTMLElement>) => {
    const down = start.current
    if (!down || down.id !== event.pointerId) return
    const position = { x: event.clientX - down.x, y: event.clientY - down.y }
    controller.chat.setState((current) => ({ ...current, position }))
  }
  return (
    <aside
      ref={root}
      hidden={!visible}
      aria-label={t`会话`}
      aria-keyshortcuts={hotkeyAria('agent.open')}
      className={`kc-chat-float${typeof position === 'string' ? ` is-${position}` : ''}${dragging ? ' is-receiving' : ''}`}
      style={
        typeof position !== 'string'
          ? {
              left: `clamp(8px, ${position.x}px, 100vw - var(--chat-w) - 8px)`,
              top: `clamp(8px, ${position.y}px, 100dvh - var(--chat-h) - 8px)`,
              right: 'auto',
            }
          : undefined
      }
    >
      <header
        className="kc-chat-head"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0 || (event.target as Element).closest('button')) return
          const rect = root.current!.getBoundingClientRect()
          start.current = { id: event.pointerId, x: event.clientX - rect.left, y: event.clientY - rect.top }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={move}
        onLostPointerCapture={() => {
          start.current = null
        }}
      >
        <MessagesSquare aria-hidden="true" size={16} />
        <strong>{t`会话`}</strong>
        <IconButton label={t`历史`} aria-pressed={history} onClick={() => set('view', history ? '' : 'history')}>
          <History />
        </IconButton>
        <IconButton
          label={t`新对话`}
          onClick={() => {
            set('session', '')
            set('view', '')
          }}
        >
          <SquarePen />
        </IconButton>
        <IconButton label={t`关闭`} hotkey="agent.open" onClick={controller.hideChat}>
          <X />
        </IconButton>
      </header>
      <div className="kc-chat-float-body">
        <PanelBoundary resetKey={widget}>
          <Suspense fallback={<p className="kc-chat-status" data-chat-loading="">{t`正在打开会话…`}</p>}>
            <Body
              ctx={{
                instance: widget,
                workspaceId,
                settings: widget.config.settings,
                dispatch,
                openDialog,
                currentSession: () => controller.chat.state.widget?.config.settings.session,
              }}
            />
          </Suspense>
        </PanelBoundary>
      </div>
    </aside>
  )
}
