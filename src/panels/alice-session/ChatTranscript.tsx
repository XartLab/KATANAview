// SPDX-License-Identifier: AGPL-3.0-only
import { useLayoutEffect, useRef } from 'react'
import type { ChatItem } from './chat-items'
import { ChatTurn } from './ChatTurn'

// 对话记录（#181）。用户的话原样写、保留换行（不当 Markdown，照 OpenAlice）。
// 新内容进来时，只有人本来就在底部附近才跟着滚到底；往上翻着看的不打断。

const FOLLOW_PX = 80

export function ChatTranscript({ items, working }: { items: readonly ChatItem[]; working: boolean }) {
  const scroller = useRef<HTMLDivElement>(null)
  const atBottom = useRef(true)
  useLayoutEffect(() => {
    const element = scroller.current
    if (element && atBottom.current) element.scrollTop = element.scrollHeight
  }, [items])
  return (
    <div
      className="kc-chat-scroll"
      ref={scroller}
      onScroll={(event) => {
        const element = event.currentTarget
        atBottom.current = element.scrollHeight - element.scrollTop - element.clientHeight < FOLLOW_PX
      }}
    >
      <div className="kc-chat-log" role="log" aria-live="polite" aria-busy={working}>
        {items.map((item) => {
          if (item.kind === 'user')
            return (
              <div key={item.key} className="kc-chat-user">
                <p>{item.text}</p>
              </div>
            )
          if (item.kind === 'assistant') return <ChatTurn key={item.key} item={item} />
          if (item.kind === 'notice')
            return (
              <p key={item.key} className="kc-chat-notice">
                {item.text}
              </p>
            )
          return (
            <details key={item.key} className="kc-chat-step">
              <summary>
                <span>认不出的记录</span>
              </summary>
              <pre>{item.json}</pre>
            </details>
          )
        })}
      </div>
    </div>
  )
}
