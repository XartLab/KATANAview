// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import type { EntryState } from '../../analysis/brief/book'
import { sentenceSegments, sentenceSources } from '../../analysis/brief/display'
import { parseBrief, type BriefDoc } from '../../analysis/brief/doc'
import { briefMarkdown } from '../../analysis/brief/markdown'
import type { ResolvedBrief } from '../../analysis/brief/resolve'
import { adviceMarker } from '../../analysis/trade-advice'
import { CiteView } from '../../analysis/views/CiteView'
import { SegmentsView } from '../../analysis/views/SegmentsView'
import { openSourceIds } from '../../connections/connect/connection'
import { renderProblem, type Problem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { usePanelHost } from '../kit/host'
import { copyText, downloadMarkdown } from '../kit/export-markdown'

// 报告里的稿件块（#2165，设计 #1802）：```katana-brief 代码块经平台按引用取数、填槽位，每句带来源角标（数据集、数据时点、被引的行），
// 没有引用、手写了数字、引用解析不到的句子不显示，在底下列「N 句没显示」与原因。
// 这里只是给人看：点「放进看板」才把稿交给稿件库、作为草稿落进看板那一格（接受、改、退回在那一格里，用户 2026-11-12 定第 6 条）。
// 「已放进」看的是稿件库里有没有这个来源（origin）的稿，不靠本块记着：刷新、换一条再回来都照样写已放进，也放不进第二份。
// 像买卖指令的措辞（#2793）在句子上标出（没显示的句子也标），个数由报告顶上的计数条数，不拦「放进看板」。

type State =
  | { kind: 'loading' }
  | { kind: 'bad'; problems: readonly Problem[] }
  | { kind: 'ready'; doc: BriefDoc; resolved: ResolvedBrief }

export function BriefBlock({ code, origin, agent }: { code: string; origin: string; agent: string }) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections).join(','))
  const sources = useSelector(host.store, (state) => JSON.stringify(state.prefs.datasetSources))
  const parsed = useMemo(() => parseBrief(code), [code])
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数里读，只用来在切了语言时重算理由
  const marks = useMemo(() => adviceMarker(i18n), [i18n, i18n.locale])
  const stamp = `${code}\n${connections}\n${sources}`
  const [done, setDone] = useState<{ stamp: string; state: State } | null>(null)
  useEffect(() => {
    if (!parsed.ok) return
    let live = true
    void host.briefs.preview(code).then((result) => {
      if (live)
        setDone({ stamp, state: result.ok ? { kind: 'ready', ...result } : { kind: 'bad', problems: result.problems } })
    })
    return () => {
      live = false
    }
  }, [host, code, parsed.ok, stamp])
  const state: State = !parsed.ok
    ? { kind: 'bad', problems: parsed.problems }
    : done?.stamp === stamp
      ? done.state
      : { kind: 'loading' }
  const placed = useSelector(
    host.briefs.store,
    (store) => store.entries.find((entry) => entry.origin === origin)?.state,
  )
  const sep = t({ message: '；', context: '原因之间的分隔符' })
  const [placing, setPlacing] = useState(false)
  const [refused, setRefused] = useState<readonly Problem[]>([])

  if (state.kind === 'loading') return <p className="kc-inbox-stale">{t`正在按引用取数…`}</p>
  if (state.kind === 'bad')
    return (
      <p className="kc-inbox-stale" role="status">
        {t`这份稿的格式认不出：${state.problems.map((problem) => renderProblem(problem, i18n)).join(sep)}`}
      </p>
    )
  const { doc, resolved } = state
  const title = t`稿 · ${doc.tradeDate}`
  const markdown = briefMarkdown({
    title,
    sections: resolved.sections,
    cites: resolved.cites,
    hidden: resolved.hidden.length,
  })
  const STATES: Record<EntryState, string> = {
    draft: t`草稿`,
    accepted: t`已接受`,
    superseded: t`已被替换`,
    rejected: t`已退回`,
  }
  const place = () => {
    setPlacing(true)
    void host.briefs.receive({ origin, agent, source: code }).then((received) => {
      setPlacing(false)
      setRefused(received.ok ? [] : received.problems)
    })
  }
  return (
    <section className="kc-inbox-brief" aria-label={title}>
      {resolved.sections.map((section) => (
        <div key={section.title}>
          <h4>{section.title}</h4>
          {section.sentences.map((sentence) => (
            <div key={sentence.id}>
              <SegmentsView segments={sentenceSegments(sentence.text, sentence.slots, resolved.cites)} marks={marks} />
              <CiteView sources={sentenceSources(i18n, sentence.cites, resolved.cites)} />
            </div>
          ))}
        </div>
      ))}
      {resolved.checks.length > 0 && (
        <div>
          <h4>{t`要验证的条件`}</h4>
          {resolved.checks.map((check, index) => (
            <div key={index}>
              <SegmentsView
                segments={sentenceSegments(check.text, check.slots, resolved.cites, check.threshold, check.percent)}
                marks={marks}
              />
              <CiteView sources={sentenceSources(i18n, check.cites, resolved.cites)} />
            </div>
          ))}
        </div>
      )}
      {resolved.hidden.length > 0 && (
        <details>
          <summary>{t`${resolved.hidden.length} 句没显示`}</summary>
          <ul>
            {resolved.hidden.map((item, index) => {
              const why = item.reasons.map((problem) => renderProblem(problem, i18n)).join(sep)
              return (
                <li key={index}>
                  <Trans>
                    <SegmentsView segments={[{ text: item.text, value: false }]} marks={marks} />：{why}
                  </Trans>
                </li>
              )
            })}
          </ul>
        </details>
      )}
      {refused.length > 0 && (
        <p className="kc-inbox-stale" role="alert">
          {refused.map((problem) => renderProblem(problem, i18n)).join(sep)}
        </p>
      )}
      <div className="kc-inbox-doc-actions">
        {placed ? (
          <span role="status">{t`已放进看板（${STATES[placed]}）：到那一格里接受、改或退回`}</span>
        ) : (
          <Button size="sm" variant="primary" disabled={placing} onClick={place}>
            {t`放进看板`}
          </Button>
        )}
        <Button size="sm" onClick={() => void copyText(markdown)}>
          {t`复制稿的 Markdown`}
        </Button>
        <Button size="sm" onClick={() => downloadMarkdown(markdown, `brief-${doc.tradeDate}.md`)}>
          {t`下载稿的 .md`}
        </Button>
      </div>
    </section>
  )
}
