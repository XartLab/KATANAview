// SPDX-License-Identifier: AGPL-3.0-only
import { CircleHelp, ShieldQuestion } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { AliceRequest } from '../../connections/alice'
import { hotkeyText } from '../../hotkeys/match'
import { Button } from '../../ui/Button'
import {
  canSkip,
  cardKey,
  choiceId,
  OTHER,
  progressOf,
  queueOf,
  rowsOf,
  skipQueue,
  textOnly,
  type KeyTarget,
} from './request-card-model'

// Agent 停下来要人回答的卡（#181）：钉在输入框上面，回答是往下走的唯一的路，不让它滚出视野（照 OpenAlice 的做法）。
// 选项照 Agent 给的原样画，按选项 id 回答，不自己编选项；允许自己写的提问多一行「其他…」，要保密的用密码框。
// #1071：选项前是方形键位标，卡有焦点时按字母选、回车回答；排队的几题在同一张卡里一题一题走。
// 键位与多题步进照 Kobra 的 question-card（kobra.systems/components/question-card，2026-10-26 实测；商业库，只记量，不取代码与样式表）。

const targetOf = (element: EventTarget): KeyTarget => {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) return 'text'
  return element instanceof Element && element.closest('button, summary') ? 'button' : 'card'
}

/** 新一题出现时把焦点交给卡，让键位立刻能用；但不抢人正在写的字：焦点在别处的输入、或输入框里已经有字，都不动。 */
function takeFocus(card: HTMLElement | null) {
  if (!card) return
  const active = document.activeElement
  const inside = !!active && !!card.closest('.kc-chat')?.contains(active)
  const typing = (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) && active.value !== ''
  if (!active || active === document.body || (inside && !typing)) card.focus({ preventScroll: true })
}

export function RequestCard({
  requests,
  onRespond,
}: {
  /** 快照里排着的全部请求（答完的会从里面消失）。 */
  requests: readonly AliceRequest[]
  onRespond: (requestId: string, optionId: string, text?: string) => Promise<void>
}) {
  /** 这一批答过的请求（队列清空、卡卸掉时归零）；先标上再发，失败了再撤回。 */
  const [answered, setAnswered] = useState<readonly string[]>([])
  const [skipped, setSkipped] = useState<readonly string[]>([])
  const [chosen, setChosen] = useState<{ id: string; value: string } | null>(null)
  const cardRef = useRef<HTMLElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const queue = queueOf(requests, answered, skipped)
  const request = queue[0]
  if (!request) return null
  const selected = chosen?.id === request.id ? chosen.value : null
  const permission = request.kind === 'permission'
  const progress = progressOf(answered.length, queue.length)

  const send = (optionId: string, text?: string) => {
    const id = request.id
    setAnswered((list) => [...list, id])
    onRespond(id, optionId, text).catch(() => {
      /* 原因由错误条写；这一题回到队里 */
      setAnswered((list) => list.filter((item) => item !== id))
    })
  }
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = targetOf(event.target)
    if (target === 'text' && event.key === 'Escape') {
      event.preventDefault()
      cardRef.current?.focus()
      return
    }
    const effect = cardKey(event, target, request, selected)
    if (!effect) return
    event.preventDefault()
    if (effect.type === 'select') setChosen({ id: request.id, value: effect.id })
    else if (effect.type === 'send') send(effect.optionId)
    else inputRef.current?.focus()
  }

  return (
    <section
      ref={cardRef}
      className={`kc-chat-request${permission ? ' is-permission' : ' is-question'}`}
      role="group"
      aria-labelledby={`req-${request.id}`}
      aria-live="polite"
      tabIndex={0}
      onKeyDown={onKeyDown}
    >
      <header className="kc-chat-request-head">
        {permission ? <ShieldQuestion aria-hidden="true" /> : <CircleHelp aria-hidden="true" />}
        <span className="kc-chat-request-kicker">
          {permission ? '需要你允许' : 'Agent 在问你'}
          {progress.total > 1 && (
            <span className="kc-chat-request-count">
              {' '}
              · 第 {progress.n} 题，共 {progress.total} 题
            </span>
          )}
        </span>
      </header>
      <RequestStep
        // 换题就换整段内容：横移的动画和这一题自己的输入都跟着重来。
        key={request.id}
        request={request}
        moved={answered.length > 0 || skipped.length > 0}
        selected={selected}
        inputRef={inputRef}
        cardRef={cardRef}
        onChoose={(value) => setChosen({ id: request.id, value })}
        onSend={send}
        onSkip={canSkip(request, queue.length) ? () => setSkipped(skipQueue(skipped, request.id)) : null}
      />
    </section>
  )
}

function RequestStep({
  request,
  moved,
  selected,
  inputRef,
  cardRef,
  onChoose,
  onSend,
  onSkip,
}: {
  request: AliceRequest
  moved: boolean
  selected: string | null
  inputRef: RefObject<HTMLInputElement | null>
  cardRef: RefObject<HTMLElement | null>
  onChoose: (value: string) => void
  onSend: (optionId: string, text?: string) => void
  onSkip: (() => void) | null
}) {
  const [answer, setAnswer] = useState('')
  const permission = request.kind === 'permission'
  const rows = rowsOf(request)
  const showText = textOnly(request) || selected === OTHER
  const tool = request.tool ? JSON.stringify(request.tool.input, null, 2) : null
  useEffect(() => takeFocus(cardRef.current), [cardRef])
  useEffect(() => {
    if (selected === OTHER) inputRef.current?.focus()
  }, [selected, inputRef])
  const keyed = rows.flatMap((_, index) => {
    const id = choiceId(index)
    return id ? [id] : []
  })
  return (
    <div className={`kc-chat-request-step${moved ? ' is-moved' : ''}`}>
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
      <div className={`kc-chat-request-actions${permission ? '' : ' is-list'}`}>
        {rows.map((row, index) => {
          const id = choiceId(index)
          const key = id ? hotkeyText(id) : ''
          const value = row.kind === 'other' ? OTHER : row.option.id
          return (
            <Button
              key={value}
              size="sm"
              className="kc-chat-request-choice"
              variant={row.kind === 'option' && row.option.tone === 'allow' ? 'primary' : undefined}
              aria-pressed={selected === value}
              aria-keyshortcuts={key || undefined}
              onClick={() => (row.kind === 'other' ? onChoose(OTHER) : onSend(row.option.id))}
            >
              {key && (
                <kbd className="kc-chat-request-key" aria-hidden="true">
                  {key}
                </kbd>
              )}
              {row.kind === 'other' ? '其他…' : row.option.label}
            </Button>
          )
        })}
      </div>
      {showText && (
        <form
          className="kc-chat-request-answer"
          onSubmit={(event) => {
            event.preventDefault()
            if (answer.trim()) onSend('', answer)
          }}
        >
          <input
            ref={inputRef}
            className="k-in"
            type={request.secret ? 'password' : 'text'}
            autoComplete="off"
            aria-label={request.options.length ? '其他回答' : '你的回答'}
            placeholder={request.options.length ? '写你自己的回答' : '你的回答'}
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
          />
          <Button size="sm" type="submit" disabled={!answer.trim()}>
            回答
          </Button>
        </form>
      )}
      {(keyed.length > 0 || onSkip) && (
        <footer className="kc-chat-request-foot">
          {keyed.length > 0 && (
            <span className="kc-chat-request-hint">
              按 {hotkeyText(keyed[0])}
              {keyed.length > 1 && `–${hotkeyText(keyed[keyed.length - 1])}`} 选，{hotkeyText('request.confirm')} 回答
            </span>
          )}
          {onSkip && (
            <Button size="sm" variant="link" onClick={onSkip}>
              先跳过
            </Button>
          )}
        </footer>
      )}
    </div>
  )
}
