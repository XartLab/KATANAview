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
import { useLayoutEffect, useReducer, useState, type ReactNode } from 'react'
import { usePanelHost, type PanelHost } from '../kit/host'
import type { ChatItem } from './chat-items'
import { toThreadMessage, type SystemKind } from './chat-messages'
import { ChatComposer } from './ChatComposer'
import { panelRefLabel, splitPanelRefs } from './panel-ref-text'
import { ChatSurface } from './ChatSurface'
import { ChatTurn } from './ChatTurn'
import { ConversationContext } from './conversation'

// 对话（#181）：用 assistant-ui（MIT）的外部存储运行时与原件画对话、管输入框和滚动；会话的状态在我们这边，这里只把它接上去。
// 用户的话原样写、保留换行（不当 Markdown，照 OpenAlice）。滚动交给 assistant-ui 的视口：人在底部才跟着滚，往上翻着看的不打断。
// 底部从上到下：状态、错误、回答卡（由 dock 传进来）、输入框。还没有话、给了 welcome 的，先画欢迎页。

// 草稿只留在内存里。历史列表会卸载输入框，发送结果可能在另一个实例挂载后才回来。
type Draft = { text: string; alert: string | null; restore?: (text: string) => void }
const savedInputs = new WeakMap<PanelHost['store'], Map<string, Draft>>()

function draftsFor(store: PanelHost['store']) {
  let drafts = savedInputs.get(store)
  if (!drafts) {
    drafts = new Map()
    savedInputs.set(store, drafts)
  }
  return drafts
}

const prepend = (message: string, draft: string) => (draft ? message + '\n' + draft : message)

export function ChatThread({
  items,
  busy,
  waiting = false,
  conversation,
  opening = false,
  panelId,
  backendId,
  recipient,
  placeholder,
  welcome,
  dock,
  onSend,
  onStop,
}: {
  items: readonly ChatItem[]
  busy: boolean
  /** 会话还在打开：输入框照常聚焦、能打字，只是发不出去。 */
  waiting?: boolean
  /** 第一条消息刚创建了当前会话。 */
  opening?: boolean
  /** 当前会话的键，没有会话是空串。 */
  conversation: string
  /** 这个对话面板的 id（「问 Agent」把摘要文字交给它的输入框）。 */
  panelId: string
  backendId: string
  recipient: string | undefined
  placeholder: string
  welcome?: ReactNode
  dock?: ReactNode
  onSend: (text: string) => Promise<void>
  onStop: () => Promise<void>
}) {
  const host = usePanelHost()
  const [, refreshAlert] = useReducer((n: number) => n + 1, 0)
  const [sending, setSending] = useState(false)
  const [referenceError, setReferenceError] = useState<string | null>(null)
  const key = JSON.stringify([panelId, backendId, conversation])
  const sendError = savedInputs.get(host.store)?.get(key)?.alert
  const runtime = useExternalStoreRuntime({
    messages: items,
    convertMessage: toThreadMessage,
    isRunning: busy,
    onNew: async (message: AppendMessage) => {
      const text = message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n')
      if (!text.trim() || sending || busy || waiting) return
      const drafts = draftsFor(host.store)
      const origin = drafts.get(key)!
      setSending(true)
      origin.alert = null
      try {
        await onSend(text)
      } catch (cause) {
        // 等 assistant-ui 清空刚提交的输入，再补回原文，保留用户接着打的字。
        await Promise.resolve()
        const error = cause instanceof Error ? cause.message : String(cause)
        const draft = drafts.get(key) ?? origin
        draft.alert = error
        if (draft.restore) draft.restore(text)
        else {
          draft.text = prepend(text, draft.text)
          drafts.set(key, draft)
        }
      } finally {
        setSending(false)
      }
    },
    onCancel: () => onStop().catch(() => {}),
  })
  const composer = runtime.thread.composer
  useLayoutEffect(() => {
    const drafts = draftsFor(host.store)
    const draft: Draft = drafts.get(key) ?? { text: '', alert: null }
    drafts.set(key, draft)
    if (opening && conversation) {
      // 第一句话开好会话后，把等待期间输入的新字接到新会话；提交的第一句已在 history 预览里。
      const initialKey = JSON.stringify([panelId, backendId, ''])
      const initial = drafts.get(initialKey)
      if (initial) {
        draft.text = initial.text
        draft.alert = initial.alert
        drafts.delete(initialKey)
      }
    }
    composer.setText(draft.text)
    draft.restore = (text) => {
      composer.setText(prepend(text, composer.getState().text))
      refreshAlert()
    }
    return () => {
      delete draft.restore
      draft.text = composer.getState().text
      if (!draft.text && !draft.alert) drafts.delete(key)
    }
  }, [backendId, composer, conversation, host.store, key, panelId, opening])
  return (
    <AssistantRuntimeProvider runtime={runtime}>
      <ConversationContext value={conversation}>
        <ChatSurface>
          {welcome && items.length === 0 ? (
            welcome
          ) : (
            <ThreadPrimitive.Viewport className="kc-chat-scroll">
              <div className="kc-chat-log" role="log" aria-live="polite" aria-busy={busy}>
                <ThreadPrimitive.Messages
                  components={{ UserMessage, AssistantMessage: recipient ? MailboxTurn : ChatTurn, SystemMessage }}
                />
              </div>
            </ThreadPrimitive.Viewport>
          )}
          <div className="kc-chat-dock">
            {dock}
            {sendError && (
              <p className="kc-chat-error" role="alert">
                {sendError}
              </p>
            )}
            {referenceError && (
              <p className="kc-chat-error" role="alert">
                {referenceError}
              </p>
            )}
            <ChatComposer
              conversation={opening ? '' : conversation}
              onError={setReferenceError}
              placeholder={placeholder}
              waiting={waiting || sending || busy}
              panelId={panelId}
              recipient={recipient}
            />
          </div>
        </ChatSurface>
      </ConversationContext>
    </AssistantRuntimeProvider>
  )
}

// 信箱只接收文本，不解释为指标脚本、看板稿或分析组件，也不推测远端工具的运行轨迹。
function MailboxTurn() {
  return <ChatTurn mailbox />
}

function UserMessage() {
  const host = usePanelHost()
  const [error, setError] = useState<string | null>(null)
  return (
    <MessagePrimitive.Root className="kc-chat-user">
      <p>
        <MessagePrimitive.Parts
          components={{
            Text: ({ text }) =>
              splitPanelRefs(text).map((seg, i) =>
                seg.kind === 'text' ? (
                  seg.text
                ) : (
                  <a
                    key={i}
                    className="kc-chat-ref"
                    aria-description={seg.ref.snapshot}
                    href="#"
                    onClick={(event) => {
                      event.preventDefault()
                      void host
                        .revealWidget(seg.ref.workspaceId, seg.ref.widgetId, seg.ref.kind)
                        .then((result) => setError(result.ok ? null : result.message))
                    }}
                  >
                    {panelRefLabel(seg.ref)}
                  </a>
                ),
              ),
          }}
        />
        {error && (
          <span role="alert" className="kc-chat-error">
            {error}
          </span>
        )}
      </p>
    </MessagePrimitive.Root>
  )
}

function SystemMessage() {
  const kind = useAuiState((state) => state.message.metadata.custom.kind as SystemKind)
  const text = useAuiState((state) =>
    state.message.content.flatMap((part) => (part.type === 'text' ? [part.text] : [])).join('\n'),
  )
  if (kind === 'notice') return <p className="kc-chat-notice">{text}</p>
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
