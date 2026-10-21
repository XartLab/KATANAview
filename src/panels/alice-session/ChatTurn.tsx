// SPDX-License-Identifier: AGPL-3.0-only
import { Markdown } from '../../ui/Markdown'
import type { ChatItem } from './chat-items'
import { ToolStep } from './ToolStep'

// Agent 的一轮（#181）：思考、工具调用收成可以点开的一行，话按 Markdown 画（不画图片、不渲染 HTML）。
// 正在写时末尾一个闪动的光标。学 Claude 网站：Agent 的话不放进气泡，平铺在对话里；过程收起来，结论在前面看得见。

export function ChatTurn({ item }: { item: Extract<ChatItem, { kind: 'assistant' }> }) {
  return (
    <div className="kc-chat-turn" aria-busy={item.streaming}>
      {item.blocks.map((block, i) => {
        if (block.kind === 'text') return <Markdown key={i} className="kc-chat-text" text={block.text} />
        if (block.kind === 'thinking')
          return (
            <details key={i} className="kc-chat-step is-thinking">
              <summary>
                <span>思考</span>
              </summary>
              <p className="kc-chat-thinking">{block.text}</p>
            </details>
          )
        if (block.kind === 'tool') return <ToolStep key={i} step={block} live={item.streaming} />
        return (
          <details key={i} className="kc-chat-step">
            <summary>
              <span>数据</span>
            </summary>
            <pre>{block.json}</pre>
          </details>
        )
      })}
      {item.streaming && <span className="kc-chat-caret" aria-hidden="true" />}
    </div>
  )
}
