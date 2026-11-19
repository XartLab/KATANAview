// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo, useState } from 'react'
import { briefMarkdown, parseBrief, resolveBrief, type ResolvedBrief } from '../../analysis/brief'
import { openSourceIds } from '../../connections/connection'
import { datasetProvider, knownDataset } from '../../connections/sources'
import { Button } from '../../ui/Button'
import { Cite, type Source } from '../../ui/Cite'
import { usePanelHost } from '../kit/host'
import { copyText, downloadMarkdown } from './export-markdown'

// 报告里的稿件块（#2165，设计 #1802）：```katana-brief 代码块经平台按引用取数、填槽位，每句带来源角标（数据集、数据时点、被引的行），
// 没有引用、手写了数字、引用解析不到的句子不显示，在底下列「N 句没显示」与原因。这是稿的第一个显示处；落进看板格子、接受 / 改 / 退回见 #2165 其余部分。

type State = { kind: 'loading' } | { kind: 'bad'; error: string } | { kind: 'ready'; brief: ResolvedBrief }

const keyColumnOf = (dataset: string) => knownDataset(dataset)?.spec.fields.find((field) => field.role === 'key')?.name

export function BriefBlock({ code }: { code: string }) {
  const { t } = useLingui()
  const host = usePanelHost()
  const connections = useSelector(host.store, (state) => openSourceIds(state.prefs.connections).join(','))
  const parsed = useMemo(() => parseBrief(code), [code])
  const stamp = `${code}\n${connections}`
  const [done, setDone] = useState<{ stamp: string; brief: ResolvedBrief } | null>(null)
  useEffect(() => {
    if (!parsed.ok) return
    let live = true
    void resolveBrief(parsed.doc, {
      keyColumn: keyColumnOf,
      load: async (dataset, params) => {
        const provider = datasetProvider(dataset, connections === '' ? [] : connections.split(','))
        if (!provider) throw new Error(t`没有连接提供这个数据集`)
        return provider.query(dataset, params, new AbortController().signal)
      },
    }).then((brief) => live && setDone({ stamp, brief }))
    return () => {
      live = false
    }
  }, [parsed, connections, stamp, t])
  const state: State = !parsed.ok
    ? { kind: 'bad', error: parsed.error }
    : done?.stamp === stamp
      ? { kind: 'ready', brief: done.brief }
      : { kind: 'loading' }

  if (state.kind === 'loading') return <p className="kc-inbox-stale">{t`正在按引用取数…`}</p>
  if (state.kind === 'bad')
    return (
      <p className="kc-inbox-stale" role="status">
        {t`这份稿的格式认不出：${state.error}`}
      </p>
    )
  const { brief } = state
  const title = t`稿 · ${brief.tradeDate}`
  const sourceOf = (name: string): Source => {
    const frozen = brief.frozen[name]!
    const known = knownDataset(frozen.dataset)
    return {
      kind: 'dataset',
      id: frozen.dataset,
      name: known?.spec.name ?? frozen.dataset,
      provider: frozen.provider,
      ...(known ? { official: known.spec.origin.official } : {}),
      asOf: frozen.asOf,
      availableAt: frozen.availableAt,
      fields: frozen.rows[0] ? Object.keys(frozen.rows[0]) : [],
      note: t`写稿时冻结的 ${frozen.rows.length} 行`,
    }
  }
  const markdown = briefMarkdown(brief, title)
  return (
    <section className="kc-inbox-brief" aria-label={title}>
      {brief.sections.map((section) => (
        <div key={section.title}>
          <h4>{section.title}</h4>
          {section.sentences.map((sentence, index) => (
            <p key={index}>
              {sentence.text}
              <Cite sources={sentence.cites.map(sourceOf)} />
            </p>
          ))}
        </div>
      ))}
      {brief.hidden.length > 0 && (
        <details>
          <summary>{t`${brief.hidden.length} 句没显示`}</summary>
          <ul>
            {brief.hidden.map((item, index) => (
              <li key={index}>{t`${item.text}：${item.reason}`}</li>
            ))}
          </ul>
        </details>
      )}
      <div className="kc-inbox-doc-actions">
        <Button size="sm" onClick={() => void copyText(markdown)}>
          {t`复制稿的 Markdown`}
        </Button>
        <Button size="sm" onClick={() => downloadMarkdown(markdown, `brief-${brief.tradeDate}.md`)}>
          {t`下载稿的 .md`}
        </Button>
      </div>
    </section>
  )
}
