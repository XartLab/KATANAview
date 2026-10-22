// SPDX-License-Identifier: AGPL-3.0-only
import { CircleHelp, ShieldQuestion } from 'lucide-react'
import { useState } from 'react'
import type { AliceRequest } from '../../connections/alice'
import { Button } from '../../ui/Button'

// Agent 停下来要人回答的卡（#181）：钉在输入框上面，回答是往下走的唯一的路，不让它滚出视野（照 OpenAlice 的做法）。
// 选项照 Agent 给的原样画，按选项 id 回答，不自己编选项；允许自己写的提问多一个输入框，要保密的用密码框。

export function RequestCard({
  request,
  queued,
  onRespond,
}: {
  request: AliceRequest
  queued: number
  onRespond: (requestId: string, optionId: string, text?: string) => Promise<void>
}) {
  const [pending, setPending] = useState<string | null>(null)
  const [answer, setAnswer] = useState('')
  const permission = request.kind === 'permission'
  const choose = async (optionId: string, text?: string) => {
    if (pending !== null) return
    setPending(optionId)
    try {
      await onRespond(request.id, optionId, text)
    } catch {
      /* 原因由错误条写 */
    } finally {
      setPending(null)
    }
  }
  const tool = request.tool ? JSON.stringify(request.tool.input, null, 2) : null
  return (
    <section
      className={`kc-chat-request${permission ? ' is-permission' : ' is-question'}`}
      role="group"
      aria-labelledby={`req-${request.id}`}
      aria-live="polite"
    >
      <header className="kc-chat-request-head">
        {permission ? <ShieldQuestion aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}
        <span className="kc-chat-request-kicker">
          {permission ? '需要你允许' : 'Agent 在问你'}
          {queued > 0 && <span> · 后面还有 {queued} 个</span>}
        </span>
      </header>
      <h3 id={`req-${request.id}`} className="kc-chat-request-title">
        {request.title}
      </h3>
      {request.description && <p className="kc-chat-request-text">{request.description}</p>}
      {request.tool && (
        <details className="kc-chat-step">
          <summary>
            <code>{request.tool.name}</code>
          </summary>
          <pre>{tool}</pre>
        </details>
      )}
      <div className="kc-chat-request-actions">
        {request.options.map((option) => (
          <Button
            key={option.id}
            size="sm"
            variant={option.tone === 'allow' ? 'primary' : undefined}
            disabled={pending !== null}
            aria-busy={pending === option.id}
            onClick={() => void choose(option.id)}
          >
            {option.label}
          </Button>
        ))}
      </div>
      {!permission && request.allowText && (
        <form
          className="kc-chat-request-answer"
          onSubmit={(event) => {
            event.preventDefault()
            if (answer.trim()) void choose('', answer)
          }}
        >
          <input
            className="k-in"
            type={request.secret ? 'password' : 'text'}
            autoComplete="off"
            aria-label={request.options.length ? '或者自己写' : '你的回答'}
            placeholder={request.options.length ? '或者自己写' : '你的回答'}
            value={answer}
            disabled={pending !== null}
            onChange={(event) => setAnswer(event.target.value)}
          />
          <Button size="sm" type="submit" disabled={pending !== null || !answer.trim()}>
            回答
          </Button>
        </form>
      )}
    </section>
  )
}
