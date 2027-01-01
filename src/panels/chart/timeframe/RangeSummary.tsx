// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { rangeMarkdown, rangeSignature } from '../../../analysis/brief/range-book'
import { sentenceSegments } from '../../../analysis/brief/display'
import { renderProblem } from '../../../i18n/problem'
import { Button } from '../../../ui/Button'
import { agentReady, askAgent } from '../../kit/ask-agent'
import { copyText } from '../../kit/export-markdown'
import { usePanelHost } from '../../kit/host'
import type { NewsRow } from '../../kit/news/news-data'
import type { PanelContext } from '../../kit/types'
import type { RailTarget } from '../news/news-rail'
import { rangePrompt } from './range-prompt'

// 区间事件栏顶部的「让 Agent 总结」（#2189 第 6 节）：按钮把区间、标的、涨跌和列表的行写成一段话放进 Agent 对话的输入框（不自动发送，用户点发送）；
// Agent 交的 katana-brief（module 为 range）由对话里的卡收下，逐句判（只能引这次列表里的某一条新闻），显示在这里，标「Agent 总结 · 建议」。
// 只给复制：不存、不生效。脚注点了，滚到列表里那一行并高亮它。

export function RangeSummary({
  ctx,
  target,
  params,
  rows,
  more,
  onJump,
}: {
  ctx: PanelContext
  target: RailTarget
  params: Readonly<Record<string, unknown>>
  rows: readonly NewsRow[]
  more: boolean
  onJump: (key: string) => void
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const ready = agent !== null && agent !== 'mcp' && agentReady(host)
  const signature = rangeSignature(params)
  const summary = useSelector(host.briefs.range.store, (state) => state.summaries[signature] ?? null)
  const ask = () => {
    host.briefs.range.expect(
      params,
      rows.map((row) => row.key),
    )
    askAgent(host, ctx.openDialog, rangePrompt({ target, params, rows, more }))
  }
  const titles = new Map(rows.map((row) => [row.key, row.title]))
  const agentName = summary?.agent ?? ''
  const { symbol, from, to } = target
  const title = t`区间总结 · ${symbol} · ${from} ~ ${to}`
  const hiddenCount = summary?.hidden.length ?? 0
  const shown = summary?.sections.reduce((sum, section) => sum + section.sentences.length, 0) ?? 0
  return (
    <div className="kc-news-summary">
      <div className="kc-news-summary-bar">
        <Button size="sm" disabled={!ready || rows.length === 0} onClick={ask}>
          {t`让 Agent 总结`}
        </Button>
        {!ready && (
          <span className="kc-news-note-inline">
            {agent === 'mcp' ? t`MCP 只收发对话，写稿请切换对话助手` : t`没连 Agent`}
          </span>
        )}
      </div>
      {summary && (
        <section className="kc-news-summary-body" aria-label={t`Agent 总结 · 建议`}>
          <h3 className="kc-news-summary-title">
            <Trans>Agent 总结 · 建议</Trans>
          </h3>
          {summary.sections.map((section) => (
            <div key={section.title}>
              <h4 className="kc-news-summary-section">{section.title}</h4>
              <ul className="kc-news-summary-list">
                {section.sentences.map((sentence) => (
                  <li key={sentence.id}>
                    {sentenceSegments(sentence.text, sentence.slots, summary.cites)
                      .map((segment) => segment.text)
                      .join('')}
                    {sentence.cites.flatMap((name, index) => {
                      const key = summary.cites[name]?.key
                      if (key === null || key === undefined) return []
                      const title = titles.get(key) ?? key
                      return [
                        <button
                          key={name}
                          type="button"
                          className="kc-news-footnote"
                          aria-label={t`来源：${title}`}
                          title={title}
                          onClick={() => onJump(key)}
                        >
                          {index + 1}
                        </button>,
                      ]
                    })}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {hiddenCount > 0 && (
            <details className="kc-news-hidden">
              <summary>{t`${hiddenCount} 句没显示`}</summary>
              <ul>
                {summary.hidden.map((item) => (
                  <li key={item.text}>
                    {item.text}
                    {' — '}
                    {item.reasons.map((reason) => renderProblem(reason, i18n)).join('; ')}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="kc-news-note-inline">{t`${agentName} 写的建议没有存，也不生效；${shown} 句都带来源，点脚注看是列表里哪一条`}</p>
          <Button size="sm" onClick={() => void copyText(rangeMarkdown(summary, title))}>
            {t`复制`}
          </Button>
        </section>
      )}
    </div>
  )
}
