// SPDX-License-Identifier: AGPL-3.0-only
import { AuiIf, ComposerPrimitive, useAui } from '@assistant-ui/react'
import { useLingui } from '@lingui/react/macro'
import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef } from 'react'
import { draftFor, draftInput, takeDraft, useDraft } from '../kit/ask-agent'

// 输入框（#181），用 assistant-ui 的 ComposerPrimitive：回车发送、Shift+回车换行，输入法选字时的回车不算；一轮在走时按钮换成「停止」。
// 样子学 Claude 网站的输入框：一块圆角的框，字在上、按钮在右下，发送是实心的圆钮。

// waiting：会话还在打开（没收到第一份快照），这时不让发，但不禁用输入框——禁用的元素会让正聚焦的输入框丢焦点（#1230）。
// 回车与提交在这里拦掉，发送钮照常置灰；字留在框里，等会话打开了再发。
// 选区永远追加到现有输入，不另开会话。草稿的保存与恢复由 ChatThread 按收件人和会话处理。
export function ChatComposer({
  placeholder,
  waiting = false,
  panelId,
  recipient,
}: {
  placeholder: string
  waiting?: boolean
  panelId: string
  recipient: string | undefined
}) {
  const { t } = useLingui()
  const aui = useAui()
  const input = useRef<HTMLTextAreaElement>(null)
  const draft = useDraft(panelId)
  useEffect(() => {
    if (!draft || draftFor(panelId)?.id !== draft.id) return
    aui.composer().setText(draftInput(aui.composer().getState().text, draft))
    takeDraft(panelId, draft.id)
    // 等输入框显示出这段字再放光标：文字进了运行时的状态，输入框在随后的渲染里才有它。
    // 不在清理里取消：takeDraft 让 draft 变成 null，这个 effect 马上会重跑，清理会把这一帧取消掉。
    requestAnimationFrame(() => {
      const element = input.current
      if (!element) return
      element.focus()
      element.setSelectionRange(element.value.length, element.value.length)
    })
  }, [aui, draft, panelId])
  return (
    <ComposerPrimitive.Root
      className="kc-chat-composer"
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
        data-agent-input=""
        onKeyDown={(event) => {
          if (waiting && event.key === 'Enter' && !event.shiftKey) event.preventDefault()
        }}
      />
      <div className="kc-chat-composer-row">
        <span className="kc-chat-hint">{recipient ? t`发给 ${recipient} · MCP` : t`回车发送 · Shift+回车换行`}</span>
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
  )
}
