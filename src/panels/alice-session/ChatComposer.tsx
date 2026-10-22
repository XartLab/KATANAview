// SPDX-License-Identifier: AGPL-3.0-only
import { ArrowUp, Square } from 'lucide-react'
import { useState, type FormEvent, type KeyboardEvent } from 'react'

// 输入框（#181）：回车发送、Shift+回车换行，输入法选字时的回车不算；一轮在走时按钮换成「停止」。
// 样子学 Claude 网站的输入框：一块圆角的框，字在上、按钮在右下，发送是实心的圆钮。

export function ChatComposer({
  busy,
  disabled,
  placeholder,
  onSend,
  onStop,
}: {
  busy: boolean
  disabled?: boolean
  placeholder: string
  onSend: (text: string) => Promise<void>
  onStop: () => Promise<void>
}) {
  const [text, setText] = useState('')
  const [sending, setSending] = useState(false)
  const ready = text.trim().length > 0 && !sending && !disabled

  const submit = async (event?: FormEvent) => {
    event?.preventDefault()
    if (busy || !ready) return
    setSending(true)
    try {
      await onSend(text.trim())
      setText('')
    } catch {
      /* 原因由上面的错误条写；字留着，可以再发 */
    } finally {
      setSending(false)
    }
  }
  const keyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <form className="kc-chat-composer" onSubmit={(event) => void submit(event)}>
      <textarea
        className="kc-chat-input"
        rows={1}
        value={text}
        placeholder={placeholder}
        aria-label="给 Agent 的话"
        disabled={disabled}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={keyDown}
      />
      <div className="kc-chat-composer-row">
        <span className="kc-chat-hint">回车发送 · Shift+回车换行</span>
        {busy ? (
          <button
            type="button"
            className="kc-chat-send is-stop"
            aria-label="停止"
            title="停止这一轮"
            onClick={() => void onStop().catch(() => {})}
          >
            <Square aria-hidden="true" />
          </button>
        ) : (
          <button type="submit" className="kc-chat-send" aria-label="发送" title="发送" disabled={!ready}>
            <ArrowUp aria-hidden="true" />
          </button>
        )}
      </div>
    </form>
  )
}
