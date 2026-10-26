// SPDX-License-Identifier: AGPL-3.0-only
import { AuiIf, ComposerPrimitive, useAui } from '@assistant-ui/react'
import { ArrowUp, Square } from 'lucide-react'
import { useEffect, useRef } from 'react'

// 输入框（#181），用 assistant-ui 的 ComposerPrimitive：回车发送、Shift+回车换行，输入法选字时的回车不算；一轮在走时按钮换成「停止」。
// 样子学 Claude 网站的输入框：一块圆角的框，字在上、按钮在右下，发送是实心的圆钮。

// waiting：会话还在打开（没收到第一份快照），这时不让发，但不禁用输入框——禁用的元素会让正聚焦的输入框丢焦点（#1230）。
// 回车与提交在这里拦掉，发送钮照常置灰；字留在框里，等会话打开了再发。
// conversation：当前会话的键；换成「没有会话」（新对话）时清掉没发的字——输入框不再靠重建清空（#1230），那些字是写给上一个对话的。
export function ChatComposer({
  placeholder,
  waiting = false,
  conversation,
}: {
  placeholder: string
  waiting?: boolean
  conversation: string
}) {
  const aui = useAui()
  const previous = useRef(conversation)
  useEffect(() => {
    if (previous.current && !conversation) aui.composer().setText('')
    previous.current = conversation
  }, [aui, conversation])
  return (
    <ComposerPrimitive.Root
      className="kc-chat-composer"
      onSubmit={(event) => {
        if (waiting) event.preventDefault()
      }}
    >
      <ComposerPrimitive.Input
        className="kc-chat-input"
        rows={1}
        maxRows={8}
        submitMode="enter"
        placeholder={placeholder}
        aria-label="给 Agent 的话"
        onKeyDown={(event) => {
          if (waiting && event.key === 'Enter' && !event.shiftKey) event.preventDefault()
        }}
      />
      <div className="kc-chat-composer-row">
        <span className="kc-chat-hint">回车发送 · Shift+回车换行</span>
        <AuiIf condition={(state) => state.thread.isRunning}>
          <ComposerPrimitive.Cancel className="kc-chat-send is-stop" aria-label="停止" title="停止这一轮">
            <Square aria-hidden="true" />
          </ComposerPrimitive.Cancel>
        </AuiIf>
        <AuiIf condition={(state) => !state.thread.isRunning}>
          <ComposerPrimitive.Send className="kc-chat-send" aria-label="发送" title="发送" disabled={waiting}>
            <ArrowUp aria-hidden="true" />
          </ComposerPrimitive.Send>
        </AuiIf>
      </div>
    </ComposerPrimitive.Root>
  )
}
