// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useAuiState } from '@assistant-ui/react'
import { useSelector } from '@tanstack/react-store'
import { NotebookPen } from 'lucide-react'
import { useEffect, useId, useMemo, useState } from 'react'
import { parseRangeBrief } from '../../analysis/brief/doc'
import type { RangeReceived } from '../../analysis/brief/range-book'
import { renderProblem } from '../../i18n/problem'
import { textOf } from '../../i18n/text'
import { usePanelHost } from '../kit/host'
import { AGENT_NAMES } from './agent-name'

// Agent 在回复里交的区间总结（#2189 第 6 节，```katana-brief 的 module 为 range）。跟看板的稿不同：它没有「放进看板」，
// 回复写完就交给区间总结（不存、不生效），显示在 K 线「区间事件」栏的顶部给人看和复制；这里只写交没交上、几句没显示。

export function RangeBriefCard({ source, index }: { source: string; index: number }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const messageId = useAuiState((state) => state.message.id)
  const done = useAuiState((state) => state.message.status?.type !== 'running')
  const parsed = useMemo(() => parseRangeBrief(source), [source])
  const origin = agent ? `${agent}:${messageId}:${index}` : null
  const [received, setReceived] = useState<RangeReceived | null>(null)
  const titleId = useId()
  useEffect(() => {
    if (!parsed.ok || !done || !agent || !origin) return
    let live = true
    void host.briefs.range.receive({ origin, agent: textOf(AGENT_NAMES[agent]), source }).then((result) => {
      if (live) setReceived((before) => (result.ok && result.duplicate && before ? before : result))
    })
    return () => {
      live = false
    }
  }, [parsed.ok, done, agent, origin, source, host])
  const shown = received?.ok ? received.shown : 0
  const hidden = received?.ok ? received.hidden : 0
  const problems = !parsed.ok ? parsed.problems : received && !received.ok ? received.problems : []
  return (
    <section
      className={`kc-chat-tool${problems.length > 0 ? ' is-invalid' : ''}`}
      role="group"
      aria-labelledby={titleId}
      data-brief="range"
    >
      <header className="kc-chat-request-head">
        <NotebookPen aria-hidden="true" />
        <span className="kc-chat-request-kicker">
          <Trans>Agent 交的区间总结</Trans>
        </span>
      </header>
      <h3 id={titleId} className="kc-chat-request-title">
        {!parsed.ok ? t`区间总结认不出` : problems.length > 0 ? t`区间总结没收下` : t`区间总结`}
      </h3>
      {parsed.ok && problems.length === 0 && (
        <p className="kc-chat-request-text">
          {received?.ok && !received.duplicate
            ? t`显示 ${shown} 句，${hidden} 句没显示。总结在 K 线「区间事件」栏的顶部，只能复制，不存、不生效。`
            : t`总结在 K 线「区间事件」栏的顶部，只能复制，不存、不生效。`}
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
    </section>
  )
}
