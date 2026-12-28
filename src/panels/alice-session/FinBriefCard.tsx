// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useAuiState } from '@assistant-ui/react'
import { useSelector } from '@tanstack/react-store'
import { NotebookPen } from 'lucide-react'
import { useEffect, useEffectEvent, useId, useMemo, useState } from 'react'
import type { FinReceived } from '../../analysis/fin-brief/book'
import { parseFinBrief } from '../../analysis/fin-brief/doc'
import { renderProblem } from '../../i18n/problem'
import { textOf } from '../../i18n/text'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { AGENT_NAMES } from './agent-name'

// Agent 在回复里交的财务分析稿（#3009，```katana-brief 的 module 为 financials）。
// 人在「AI 财务分析」里点过「让 Agent 写」（这只票在等稿）：回复写完就收下，作为草稿落进那只票的财务区（同区间总结，人已经要了）；
// 没在等的（Agent 自己写的、刷新后重读的历史）：给一个「收进财务分析」按钮，点了才收（同早报的「放进看板」，用户 2026-11-12 定第 6 条）。
// 收下的都是草稿：接受、退回在个股详情或分析组件的「AI 财务分析」里做。

export function FinBriefCard({ source, index }: { source: string; index: number }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const book = host.briefs.financials
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const messageId = useAuiState((state) => state.message.id)
  const done = useAuiState((state) => state.message.status?.type !== 'running')
  const parsed = useMemo(() => parseFinBrief(source), [source])
  const origin = agent ? `${agent}:${messageId}:${index}:${digest(source)}` : null
  const symbol = parsed.ok ? parsed.doc.symbol : null
  const waiting = useSelector(book.store, (state) => (symbol ? state.waiting[symbol] !== undefined : false))
  const placed = useSelector(book.store, (state) =>
    origin ? (state.entries.find((entry) => entry.origin === origin) ?? null) : null,
  )
  const [received, setReceived] = useState<FinReceived | null>(null)
  const [busy, setBusy] = useState(false)
  const titleId = useId()
  const receive = () => {
    if (!agent || !origin) return
    setBusy(true)
    void book.receive({ origin, agent: textOf(AGENT_NAMES[agent]), source }).then((result) => {
      setBusy(false)
      setReceived(result)
    })
  }
  // 自动收不碰 busy（effect 里不同步改 state）：结果回来再写。
  const autoReceive = useEffectEvent(() => {
    if (busy || received !== null || !agent || !origin) return
    void book.receive({ origin, agent: textOf(AGENT_NAMES[agent]), source }).then(setReceived)
  })
  // 在等这只票的稿：回复写完就收（只收一次，同一个来源收过就是重复）。
  useEffect(() => {
    if (parsed.ok && done && waiting && !placed && origin) autoReceive()
  }, [parsed.ok, done, waiting, placed, origin])
  const problems = !parsed.ok ? parsed.problems : received && !received.ok ? received.problems : []
  const where = symbol ?? ''
  return (
    <section
      className={`kc-chat-tool${problems.length > 0 ? ' is-invalid' : ''}`}
      role="group"
      aria-labelledby={titleId}
      data-brief="financials"
    >
      <header className="kc-chat-request-head">
        <NotebookPen aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 交的财务分析稿</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {!parsed.ok ? t`财务分析稿认不出` : placed ? t`已收进「AI 财务分析」· ${where}` : t`AI 财务分析 · ${where}`}
      </h3>
      {parsed.ok && problems.length === 0 && (
        <p className="kc-chat-request-text">
          {placed
            ? t`显示 ${countShown(placed)} 句，${placed.gaps.length} 句缺数，${placed.hidden.length} 句没显示。草稿不生效，到个股详情或「财务分析」的「AI 财务分析」里接受或退回。`
            : t`点「收进财务分析」才作为草稿收下；不点就只留在对话里。`}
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
          <Button variant="primary" size="sm" disabled={!done || !agent || busy} onClick={receive}>
            {t`收进财务分析`}
          </Button>
        </div>
      )}
    </section>
  )
}

/**
 * 稿的原文摘一个短指纹放进来源：模拟 Agent 的回复编号按会话从头数（新开一个会话又是 m-1），只用回复编号的话，新会话里交的第二份稿会被当成第一份的重复。
 * 原文一样的稿本来就是同一份，按指纹认成重复也对。djb2，32 位，只用来区分，不防碰撞攻击。
 */
function digest(text: string): string {
  let hash = 5381
  for (let i = 0; i < text.length; i += 1) hash = (hash * 33 + text.charCodeAt(i)) | 0
  return (hash >>> 0).toString(36)
}

const countShown = (entry: { blocks: Record<string, readonly unknown[]> }) =>
  Object.values(entry.blocks).reduce((sum, list) => sum + list.length, 0)
