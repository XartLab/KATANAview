// SPDX-License-Identifier: AGPL-3.0-only
import { AuiIf, ComposerPrimitive, useAui, useAuiState } from '@assistant-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { takeDraft, useDraft } from '../kit/ask-agent'

// 输入框（#181），用 assistant-ui 的 ComposerPrimitive：回车发送、Shift+回车换行，输入法选字时的回车不算；一轮在走时按钮换成「停止」。
// 样子学 Claude 网站的输入框：一块圆角的框，字在上、按钮在右下，发送是实心的圆钮。

// waiting：会话还在打开（没收到第一份快照），这时不让发，但不禁用输入框——禁用的元素会让正聚焦的输入框丢焦点（#1230）。
// 回车与提交在这里拦掉，发送钮照常置灰；字留在框里，等会话打开了再发。
// conversation：当前会话的键；换成「没有会话」（新对话）时清掉没发的字——输入框不再靠重建清空（#1230），那些字是写给上一个对话的。
// panelId：这个对话面板的 id。「问 Agent」（#786）把摘要文字留在短暂通道里，等没有会话的输入框来取：放进去、焦点落到输入框、光标停在末尾，不发送。
// 取走的动作排在「换成新对话就清字」后面（同一个组件里的 effect 按声明先后执行）：新开会话那一刻先清掉上一个对话没发的字，再放摘要，摘要不会被这次清空吞掉。
// 只在没有会话时取：「问 Agent」先把面板的会话清空再留字，会话键还没变空的那一渲染不取，等清空的那一渲染一并处理。
export function ChatComposer({
  placeholder,
  waiting = false,
  conversation,
  panelId,
}: {
  placeholder: string
  waiting?: boolean
  conversation: string
  panelId: string
}) {
  const { t } = useLingui()
  const aui = useAui()
  const input = useRef<HTMLTextAreaElement>(null)
  const previous = useRef(conversation)
  const draft = useDraft(panelId)
  // 唤起的光环与思考时的流光（#1762）：一段对话的第一轮开始时数一次，号当 key 让光环放一遍；之后的发话不放（那只是「发送」，不是「唤起」）。
  // 一轮在走时输入框的边上有一段光在转。由运行时的状态推导，在渲染时调整（不放 effect）：running 从否变是的那一次渲染里判断。
  const running = useAuiState((state) => state.thread.isRunning)
  const asked = useAuiState((state) => state.thread.messages.filter((message) => message.role === 'user').length)
  const [seen, setSeen] = useState({ running, runs: 0 })
  if (seen.running !== running) setSeen({ running, runs: seen.runs + (running && asked <= 1 ? 1 : 0) })
  useEffect(() => {
    if (previous.current && !conversation) aui.composer().setText('')
    previous.current = conversation
  }, [aui, conversation])
  useEffect(() => {
    if (!draft || conversation) return
    aui.composer().setText(draft.text)
    takeDraft(panelId, draft.id)
    // 顶栏唤起入口来的一句话（#1762）是人自己打的：放进来就发，不用再按一次回车。会话还在打开（waiting）时不发，字留在框里。
    if (draft.send && !waiting) {
      aui.composer().send()
      return
    }
    // 等输入框显示出这段字再放光标：文字进了运行时的状态，输入框在随后的渲染里才有它。
    // 不在清理里取消：takeDraft 让 draft 变成 null，这个 effect 马上会重跑，清理会把这一帧取消掉。
    requestAnimationFrame(() => {
      const element = input.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    })
  }, [aui, conversation, draft, panelId, waiting])
  return (
    <>
      {seen.runs > 0 && <span key={seen.runs} className="kc-chat-halo" data-run={seen.runs} aria-hidden="true" />}
      <ComposerPrimitive.Root
        className="kc-chat-composer"
        data-running={running ? '' : undefined}
        onSubmit={(event) => {
          if (waiting) event.preventDefault()
        }}
      >
        <ComposerPrimitive.Input
          ref={input}
          className="kc-chat-input"
          rows={1}
          maxRows={8}
          submitMode="enter"
          placeholder={placeholder}
          aria-label={t`给 Agent 的话`}
          onKeyDown={(event) => {
            if (waiting && event.key === 'Enter' && !event.shiftKey) event.preventDefault()
          }}
        />
        {running && (
          <span className="kc-chat-rim" aria-hidden="true">
            <i />
          </span>
        )}
        <div className="kc-chat-composer-row">
          <span className="kc-chat-hint">{t`回车发送 · Shift+回车换行`}</span>
          <AuiIf condition={(state) => state.thread.isRunning}>
            <ComposerPrimitive.Cancel
              className="kc-chat-send is-stop"
              aria-label={t`停止`}
              title={t({ message: '停止这一轮', context: 'tooltip' })}
            >
              <Square aria-hidden="true" />
            </ComposerPrimitive.Cancel>
          </AuiIf>
          <AuiIf condition={(state) => !state.thread.isRunning}>
            <ComposerPrimitive.Send
              className="kc-chat-send"
              aria-label={t`发送`}
              title={t({ message: '发送', context: 'tooltip' })}
              disabled={waiting}
            >
              <ArrowUp aria-hidden="true" />
            </ComposerPrimitive.Send>
          </AuiIf>
        </div>
      </ComposerPrimitive.Root>
    </>
  )
}
