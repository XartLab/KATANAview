// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useAuiState } from '@assistant-ui/react'
import { useSelector } from '@tanstack/react-store'
import { NotebookPen, ScanSearch } from 'lucide-react'
import { use, useId, useMemo, useState } from 'react'
import type { EntryState } from '../../analysis/brief/book'
import { parseBrief } from '../../analysis/brief/doc'
import { briefToolName } from '../../analysis/tools'
import { briefAdviceCount } from '../../analysis/trade-advice'
import { renderProblem, type Problem } from '../../i18n/problem'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { AGENT_NAMES } from './agent-name'
import { ConversationContext } from './conversation'

// Agent 在回复里交的稿（#1802，```katana-brief）。用户 2026-11-12 定（第 6 条）：稿不自动落进看板。
// 卡上先认格式：认得出的写是哪一格、哪一天，给一个「放进看板」按钮，点了才交给稿件库、作为草稿落进那一格；
// 不点就只留在对话里。认不出的列原因，不给按钮。全文在看板里看、在那里接受、改或退回。
// 「已放进」看的是稿件库里有没有这个来源（Agent + 会话 + 回复编号 + 第几个稿）的稿，不靠卡片自己记着：
// 对话面板重画、刷新后重读历史，卡片照样写「已放进」，也放不进第二份。
// 稿里像买卖指令的措辞（#2793）在卡上写个数（句子不在这里画，放进看板后在格子里逐句标出）；只是提醒，不拦「放进看板」。

export function BriefCard({ source, index }: { source: string; index: number }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const messageId = useAuiState((state) => state.message.id)
  const done = useAuiState((state) => state.message.status?.type !== 'running')
  const parsed = useMemo(() => parseBrief(source), [source])
  const advice = parsed.ok ? briefAdviceCount(parsed.doc) : 0
  // 来源带上会话的键：消息编号只在一个会话里唯一，每次「让 Agent 写」都开新会话，不带会跟先前会话里同一位置的稿撞上（#3014）。
  const conversation = use(ConversationContext)
  const origin = agent ? `${agent}:${conversation}:${messageId}:${index}` : null
  const placed = useSelector(host.briefs.store, (state) => {
    const entry = origin ? state.entries.find((item) => item.origin === origin) : undefined
    if (!entry) return null
    const sentences = entry.sections.reduce((sum, section) => sum + section.sentences.length, 0)
    const checks = state.checks.filter((check) => check.entry === entry.id).length
    return { state: entry.state, shown: sentences + checks, hidden: entry.hidden.length }
  })
  const [placing, setPlacing] = useState(false)
  const [problems, setProblems] = useState<readonly Problem[]>(parsed.ok ? [] : parsed.problems)
  const titleId = useId()
  const STATES: Record<EntryState, string> = {
    draft: t`草稿`,
    accepted: t`已接受`,
    superseded: t`已被替换`,
    rejected: t`已退回`,
  }
  const place = () => {
    if (!agent || !origin) return
    setPlacing(true)
    void host.briefs.receive({ origin, agent: textOf(AGENT_NAMES[agent]), source }).then((received) => {
      setPlacing(false)
      setProblems(received.ok ? [] : received.problems)
    })
  }
  const where = parsed.ok ? briefToolName(parsed.doc.module) : null
  return (
    <section
      className={`kc-chat-tool${parsed.ok ? '' : ' is-invalid'}`}
      role="group"
      aria-labelledby={titleId}
      data-brief={parsed.ok ? parsed.doc.module : undefined}
    >
      <header className="kc-chat-request-head">
        <NotebookPen aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 交的稿</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {!parsed.ok
          ? t`稿认不出，放不进看板`
          : placed
            ? t`已放进「${where}」· ${parsed.doc.tradeDate}（${STATES[placed.state]}）`
            : t`「${where}」· ${parsed.doc.tradeDate}`}
      </h3>
      {parsed.ok && (
        <p className="kc-chat-request-text">
          {placed
            ? t`显示 ${placed.shown} 句，${placed.hidden} 句没显示。草稿不生效，到看板那一格里接受、改或退回。`
            : t`点「放进看板」才作为草稿落进那一格；不点就只留在对话里。`}
        </p>
      )}
      {advice > 0 && (
        <p className="k-mark-counter kc-chat-request-text">
          <ScanSearch aria-hidden="true" />
          {t`稿里有 ${advice} 处像买卖指令的措辞，放进看板后逐句标出`}
        </p>
      )}
      {problems.length > 0 && (
        <ul className="kc-chat-tool-problems">
          {problems.map((problem) => {
            const text = renderProblem(problem, i18n)
            return <li key={text}>{text}</li>
          })}
        </ul>
      )}
      {parsed.ok && !placed && (
        <div className="kc-chat-request-actions">
          <Button variant="primary" size="sm" disabled={!done || !agent || placing} onClick={place}>
            {t`放进看板`}
          </Button>
        </div>
      )}
    </section>
  )
}
