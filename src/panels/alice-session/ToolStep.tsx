// SPDX-License-Identifier: AGPL-3.0-only
import { Check, LoaderCircle, X } from 'lucide-react'
import type { ChatBlock } from './chat-items'

// Agent 调用的一次工具（#181）：收成一行（调了什么、参数摘要、成没成），点开看参数与结果。
// 还没有结果、这一轮还在写的是「进行中」；这一轮写完了还没有结果的，不再转圈（被停下了，或者工具没回）。

export function ToolStep({ step, live }: { step: Extract<ChatBlock, { kind: 'tool' }>; live: boolean }) {
  const state = step.result === null ? (live ? 'running' : 'none') : step.failed ? 'failed' : 'done'
  const icon =
    state === 'running' ? (
      <LoaderCircle className="is-spin" aria-label="进行中" />
    ) : state === 'failed' ? (
      <X aria-label="失败" />
    ) : state === 'done' ? (
      <Check aria-label="完成" />
    ) : null
  return (
    <details className={`kc-chat-step is-${state}`}>
      <summary>
        {icon}
        <span>
          调用 <code>{step.name}</code>
        </span>
        {step.summary && <span className="kc-chat-step-summary">{step.summary}</span>}
      </summary>
      {step.input && (
        <>
          <p className="kc-chat-step-label">参数</p>
          <pre>{step.input}</pre>
        </>
      )}
      {step.result !== null && (
        <>
          <p className="kc-chat-step-label">{step.failed ? '出错' : '结果'}</p>
          <pre>{step.result}</pre>
        </>
      )}
    </details>
  )
}
