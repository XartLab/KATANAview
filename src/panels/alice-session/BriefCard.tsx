// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useAuiState } from '@assistant-ui/react'
import { useSelector } from '@tanstack/react-store'
import { NotebookPen } from 'lucide-react'
import { useContext, useId, useMemo, useState } from 'react'
import type { EntryState } from '../../analysis/brief/book'
import { parseBrief } from '../../analysis/brief/doc'
import { briefToolName } from '../../analysis/tools'
import { renderProblem, type Problem } from '../../i18n/problem'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { AGENT_NAMES } from './agent-name'
import { conversationContext } from './conversation'

// Agent 在回复里交的稿（#1802，```katana-brief）。用户 2026-11-12 定（第 6 条）：稿不自动落进看板。
// 卡上先认格式：认得出的写是哪一格、哪一天，给一个「放进看板」按钮，点了才交给稿件库、作为草稿落进那一格；
// 不点就只留在对话里。认不出的列原因，不给按钮。全文在看板里看、在那里接受、改或退回。
// 「已放进」看的是稿件库里有没有这个来源（Agent + 会话 + 回复编号 + 第几个稿）的稿，不靠卡片自己记着：
// 对话面板重画、刷新后重读历史，卡片照样写「已放进」，也放不进第二份。

export function BriefCard({ source, index }: { source: string; index: number }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const messageId = useAuiState((state) => state.message.id)
  const done = useAuiState((state) => state.message.status?.type !== 'running')
  const parsed = useMemo(() => parseBrief(source), [source])
  // 来源带上会话：消息编号是会话里的序号，只用它会跟别的会话里同一位置的稿撞上（conversation.ts）。
  const conversation = useContext(conversationContext)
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
  // 个股分析稿（#2770）进报告库，在品种详情的「分析」里接受或退回；别的进看板那一格。
  const stock = parsed.ok && parsed.doc.module === 'stock'
  const where = parsed.ok
    ? stock
      ? `${briefToolName(parsed.doc.module)} · ${parsed.doc.symbol ?? ''}`
      : briefToolName(parsed.doc.module)
    : null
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
          ? t`稿认不出，放不进看板，也放不进报告库`
          : placed
            ? t`已放进「${where}」· ${parsed.doc.tradeDate}（${STATES[placed.state]}）`
            : t`「${where}」· ${parsed.doc.tradeDate}`}
      </h3>
      {parsed.ok && (
        <p className="kc-chat-request-text">
          {placed
            ? stock
              ? t`显示 ${placed.shown} 句，${placed.hidden} 句没显示。草稿不生效，到品种详情的「分析」里接受或退回。`
              : t`显示 ${placed.shown} 句，${placed.hidden} 句没显示。草稿不生效，到看板那一格里接受、改或退回。`
            : stock
              ? t`点「放进报告库」才作为草稿归档（品种详情的「分析」、收件箱的「报告库」里都看得到）；不点就只留在对话里。`
              : t`点「放进看板」才作为草稿落进那一格；不点就只留在对话里。`}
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
            {stock ? t`放进报告库` : t`放进看板`}
          </Button>
        </div>
      )}
    </section>
  )
}
