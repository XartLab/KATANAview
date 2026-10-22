// SPDX-License-Identifier: AGPL-3.0-only
import {
  MessagePrimitive,
  useAuiState,
  type DataMessagePartProps,
  type ReasoningMessagePartProps,
  type TextMessagePartProps,
} from '@assistant-ui/react'
import { Markdown } from '../../ui/Markdown'
import { ToolStep } from './ToolStep'

// Agent 的一轮（#181）：思考、工具调用收成可以点开的一行，话按 Markdown 画（不画图片、不渲染 HTML）。
// 正在写时末尾一个闪动的光标。学 Claude 网站：Agent 的话不放进气泡，平铺在对话里；过程收起来，结论在前面看得见。
// 各段由 assistant-ui 的 MessagePrimitive.Parts 按类型分给下面几个组件画。

export function ChatTurn() {
  const streaming = useAuiState((state) => state.message.status?.type === 'running')
  return (
    <MessagePrimitive.Root className="kc-chat-turn" aria-busy={streaming}>
      <MessagePrimitive.Parts
        components={{ Text, Reasoning, tools: { Fallback: ToolStep }, data: { Fallback: Data } }}
      />
      {streaming && <span className="kc-chat-caret" aria-hidden="true" />}
    </MessagePrimitive.Root>
  )
}

function Text({ text }: TextMessagePartProps) {
  return <Markdown className="kc-chat-text" text={text} />
}

function Reasoning({ text }: ReasoningMessagePartProps) {
  return (
    <details className="kc-chat-step is-thinking">
      <summary>
        <span>思考</span>
      </summary>
      <p className="kc-chat-thinking">{text}</p>
    </details>
  )
}

function Data({ data }: DataMessagePartProps<string>) {
  return (
    <details className="kc-chat-step">
      <summary>
        <span>数据</span>
      </summary>
      <pre>{data}</pre>
    </details>
  )
}
