// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useAuiState } from '@assistant-ui/react'
import { useSelector } from '@tanstack/react-store'
import { NotebookPen } from 'lucide-react'
import { useEffect, useId, useState } from 'react'
import type { ReceiveResult } from '../../analysis/brief/book'
import { briefToolName } from '../../analysis/tools'
import { renderProblem } from '../../i18n/problem'
import { textOf } from '../../i18n/text'
import { usePanelHost } from '../kit/host'
import { AGENT_NAMES } from './agent-name'

// Agent 在回复里交的稿（#1802，```katana-brief）：回复写完就交给稿件库（已定第 6 条：自动落进看板的格子当草稿，不生效），
// 对话里只画一张结果小卡：放进了哪一格、显示几句、几句没显示；认不出的列原因。全文在看板里看、在那里接受。
// 同一份回复（Agent + 回复编号 + 第几个稿）只收一次：对话面板重画、刷新后重读历史都不会再落一份。

export function BriefCard({ source, index }: { source: string; index: number }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const messageId = useAuiState((state) => state.message.id)
  const done = useAuiState((state) => state.message.status?.type !== 'running')
  const [result, setResult] = useState<ReceiveResult | null>(null)
  const titleId = useId()
  useEffect(() => {
    if (!done || !agent) return
    let live = true
    void host.briefs
      .receive({ origin: `${agent}:${messageId}:${index}`, agent: textOf(AGENT_NAMES[agent]), source })
      .then((received) => {
        if (live) setResult(received)
      })
    return () => {
      live = false
    }
  }, [done, agent, messageId, index, source, host.briefs])
  const where = result?.ok ? briefToolName(result.module) : null
  return (
    <section
      className={`kc-chat-tool${result && !result.ok ? ' is-invalid' : ''}`}
      role="group"
      aria-labelledby={titleId}
    >
      <header className="kc-chat-request-head">
        <NotebookPen aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 交的稿</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {result === null
          ? t`正在收稿…`
          : result.ok
            ? t`已放进「${where}」· ${result.tradeDate}（草稿）`
            : t`稿认不出，没有放进看板`}
      </h3>
      {result?.ok && !result.duplicate && (
        <p className="kc-chat-request-text">
          {t`显示 ${result.shown} 句，${result.hidden} 句没显示。草稿不生效，到看板那一格里接受、改或退回。`}
        </p>
      )}
      {result && !result.ok && (
        <ul className="kc-chat-tool-problems">
          {result.problems.map((problem) => {
            const text = renderProblem(problem, i18n)
            return <li key={text}>{text}</li>
          })}
        </ul>
      )}
    </section>
  )
}
