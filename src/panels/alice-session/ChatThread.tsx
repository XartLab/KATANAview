// SPDX-License-Identifier: AGPL-3.0-only
import {
  AssistantRuntimeProvider,
  MessagePrimitive,
  ThreadPrimitive,
  useAuiState,
  useExternalStoreRuntime,
  type AppendMessage,
} from '@assistant-ui/react'
import { Trans } from '@lingui/react/macro'
import { createContext, use, type ReactNode } from 'react'
import { Button } from '../../ui/Button'
import type { ChatItem } from './chat-items'
import { toThreadMessage, type SystemKind } from './chat-messages'
import { ChatComposer } from './ChatComposer'
import { ChatTurn } from './ChatTurn'

// 对话（#181）：用 assistant-ui（MIT）的外部存储运行时与原件画对话、管输入框和滚动；会话的状态在我们这边，这里只把它接上去。
// 用户的话原样写、保留换行（不当 Markdown，照 OpenAlice）。滚动交给 assistant-ui 的视口：人在底部才跟着滚，往上翻着看的不打断。
// 底部从上到下：状态、错误、回答卡（由 dock 传进来）、输入框。还没有话、给了 welcome 的，先画欢迎页。

/** 提示末尾那句能点的话（计量拒绝时指向「设置 › AI 用量」）点了做什么：打开设置窗口的某一页。 */
const OpenPageContext = createContext<(page: string) => void>(() => {})

const textOf = (message: AppendMessage): string =>
  message.content
    .flatMap((part) => (part.type === 'text' ? [part.text] : []))
    .join('\n')
    .trim()

export function ChatThread({
  items,
  busy,
  waiting = false,
  conversation,
  panelId,
  placeholder,
  welcome,
  dock,
  onSend,
  onStop,
  onOpenPage,
}: {
  items: readonly ChatItem[]
  busy: boolean
  /** 会话还在打开：输入框照常聚焦、能打字，只是发不出去。 */
  waiting?: boolean
  /** 当前会话的键，没有会话是空串。 */
  conversation: string
  /** 这个对话面板的 id（「问 Agent」把摘要文字交给它的输入框）。 */
  panelId: string
  placeholder: string
  welcome?: ReactNode
  dock?: ReactNode
  onSend: (text: string) => Promise<void>
  onStop: () => Promise<void>
  onOpenPage?: (page: string) => void
}) {
  const runtime = useExternalStoreRuntime({
    messages: items,
    convertMessage: toThreadMessage,
    isRunning: busy,
    onNew: async (message) => {
      const text = textOf(message)
      // 原因由上面的错误条写。
      if (text) await onSend(text).catch(() => {})
    },
    onCancel: () => onStop().catch(() => {}),
  })
  return (
    <OpenPageContext value={onOpenPage ?? (() => {})}>
      <AssistantRuntimeProvider runtime={runtime}>
        <ThreadPrimitive.Root className="kc-chat">
          {welcome && items.length === 0 ? (
            welcome
          ) : (
            <ThreadPrimitive.Viewport className="kc-chat-scroll">
              <div className="kc-chat-log" role="log" aria-live="polite" aria-busy={busy}>
                <ThreadPrimitive.Messages components={{ UserMessage, AssistantMessage: ChatTurn, SystemMessage }} />
              </div>
            </ThreadPrimitive.Viewport>
          )}
          <div className="kc-chat-dock">
            {dock}
            <ChatComposer placeholder={placeholder} waiting={waiting} conversation={conversation} panelId={panelId} />
          </div>
        </ThreadPrimitive.Root>
      </AssistantRuntimeProvider>
    </OpenPageContext>
  )
}

function UserMessage() {
  return (
    <MessagePrimitive.Root className="kc-chat-user">
      <p>
        <MessagePrimitive.Parts components={{ Text: ({ text }) => text }} />
      </p>
    </MessagePrimitive.Root>
  )
}

function SystemMessage() {
  const kind = useAuiState((state) => state.message.metadata.custom.kind as SystemKind)
  const link = useAuiState((state) => state.message.metadata.custom.link as { label: string; page: string } | undefined)
  const openPage = use(OpenPageContext)
  const text = useAuiState((state) =>
    state.message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
  )
  if (kind === 'notice')
    return (
      <p className="kc-chat-notice">
        <span>
          {text}
          {link && (
            <>
              {' '}
              <Button variant="link" size="sm" onClick={() => openPage(link.page)}>
                {link.label}
              </Button>
            </>
          )}
        </span>
      </p>
    )
  return (
    <details className="kc-chat-step">
      <summary>
        <span>
          <Trans>认不出的记录</Trans>
        </span>
      </summary>
      <pre>{text}</pre>
    </details>
  )
}
