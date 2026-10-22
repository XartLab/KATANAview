// SPDX-License-Identifier: AGPL-3.0-only
import { AuiIf, ComposerPrimitive } from '@assistant-ui/react'
import { ArrowUp, Square } from 'lucide-react'

// 输入框（#181），用 assistant-ui 的 ComposerPrimitive：回车发送、Shift+回车换行，输入法选字时的回车不算；一轮在走时按钮换成「停止」。
// 样子学 Claude 网站的输入框：一块圆角的框，字在上、按钮在右下，发送是实心的圆钮。

export function ChatComposer({ placeholder }: { placeholder: string }) {
  return (
    <ComposerPrimitive.Root className="kc-chat-composer">
      <ComposerPrimitive.Input
        className="kc-chat-input"
        rows={1}
        maxRows={8}
        submitMode="enter"
        placeholder={placeholder}
        aria-label="给 Agent 的话"
      />
      <div className="kc-chat-composer-row">
        <span className="kc-chat-hint">回车发送 · Shift+回车换行</span>
        <AuiIf condition={(state) => state.thread.isRunning}>
          <ComposerPrimitive.Cancel className="kc-chat-send is-stop" aria-label="停止" title="停止这一轮">
            <Square aria-hidden="true" />
          </ComposerPrimitive.Cancel>
        </AuiIf>
        <AuiIf condition={(state) => !state.thread.isRunning}>
          <ComposerPrimitive.Send className="kc-chat-send" aria-label="发送" title="发送">
            <ArrowUp aria-hidden="true" />
          </ComposerPrimitive.Send>
        </AuiIf>
      </div>
    </ComposerPrimitive.Root>
  )
}
