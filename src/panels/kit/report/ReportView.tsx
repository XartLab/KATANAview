// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { BriefEntry, EntryState } from '../../../analysis/brief/book'
import { sentenceSegments, sentenceSources } from '../../../analysis/brief/display'
import { entryDrift, type CiteDrift } from '../../../analysis/brief/library'
import type { StoredSentence } from '../../../analysis/brief/resolve'
import { partTitles, stockParts } from '../../../analysis/brief/stock'
import type { OpenTable } from '../../../analysis/functions'
import { CiteView } from '../../../analysis/views/CiteView'
import { SegmentsView } from '../../../analysis/views/SegmentsView'
import { now } from '../../../connections/clock'
import { datasetName } from '../../../connections/dataset-names'
import { renderProblem } from '../../../i18n/problem'
import '../../../styles/report.css'
import { formatMonthDayMinute } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Button } from '../../../ui/Button'
import { Led, type LedState } from '../../../ui/Led'
import { copyText, downloadMarkdown } from '../export-markdown'
import { usePanelHost } from '../host'
import { dataTimeText, fixedFooter, partNote, reportFileName, reportMarkdown, stateName } from './report-text'

// 一份稿（#2770，TSP K14、K15）：品种详情的「分析」与收件箱的「报告库」共用。
// 顶上一行是状态（状态灯 + 谁写的、几点收的）与这个状态能做的事；下面是关注方向、数据时刻与「数据已更新」；
// 个股分析稿按固定的四节画，缺数据的节由平台写「这节没有数据：缺 X」；句末角标点开看数据集、参数、数据时刻，能「打开原表」。
// 末尾固定两行（合规提示、数据口径）由界面写，不靠模型（TSP H07）。
// 比 TSP 多的：每句可点回数据来源；数不由模型写；写明稿写于哪个数据时刻，打开时重取对比，变了标「数据已更新」。

const LED: Record<EntryState, LedState> = { draft: 'warn', accepted: 'ok', superseded: 'off', rejected: 'off' }

type Drift = { state: 'checking' } | { state: 'done'; at: number; cites: Record<string, CiteDrift> }
type Checked = { id: string; round: number; at: number; cites: Record<string, CiteDrift> }

export function ReportView({
  entry,
  openTable,
  onRewrite,
}: {
  entry: BriefEntry
  openTable?: OpenTable
  /** 「按这份的关注方向重写」（个股分析稿）：没给就不出这个按钮。 */
  onRewrite?: (focus: string | null) => void
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const host = usePanelHost()
  const [checked, setChecked] = useState<Checked | null>(null)
  const [round, setRound] = useState(0)
  const [copied, setCopied] = useState<{ id: string; ok: boolean } | null>(null)
  const names = (dataset: string) => datasetName(i18n, dataset)
  // 打开一份稿就重取一次，跟写稿时比（只比被引的那几行）；「再核对」再取一次。
  useEffect(() => {
    let live = true
    void host.briefs.drift(entry.id).then((cites) => {
      if (live) setChecked({ id: entry.id, round, at: now(), cites })
    })
    return () => {
      live = false
    }
  }, [host, entry.id, round])
  const current: Drift =
    checked?.id === entry.id && checked.round === round
      ? { state: 'done', at: checked.at, cites: checked.cites }
      : { state: 'checking' }
  const changed = (sentence: StoredSentence) =>
    current.state === 'done' &&
    sentence.cites.some((name) => {
      const state = current.cites[name]?.state
      return state === 'changed' || state === 'gone'
    })
  const markdown = () => reportMarkdown(entry, names, zone)
  const sep = t({ message: '；', context: '原因之间的分隔符' })
  const time = dataTimeText(entry, zone)

  const sentence = (item: StoredSentence) => (
    <p key={item.id} className="kc-an-text is-body kc-rp-sentence" data-sentence={item.id}>
      <SegmentsView segments={sentenceSegments(item.text, item.slots, entry.cites)} />{' '}
      <CiteView sources={sentenceSources(i18n, item.cites, entry.cites)} openTable={openTable} />
      {changed(item) && <span className="kc-rp-tag is-warn">{t`数已更新`}</span>}
    </p>
  )
  const titles = partTitles()
  const body =
    entry.module === 'stock'
      ? stockParts(entry.sections, entry.gaps ?? {}).map((view) => (
          <section key={view.part} className="kc-rp-part" aria-label={titles[view.part]} data-part={view.part}>
            <h4>{titles[view.part]}</h4>
            {view.kind === 'sentences' ? (
              view.section.sentences.map(sentence)
            ) : (
              <p className="kc-rp-gap" data-gap={view.kind}>
                {partNote(view, names)}
              </p>
            )}
          </section>
        ))
      : entry.sections.map((section, index) => (
          <section key={`${section.title}-${index}`} className="kc-rp-part" aria-label={section.title}>
            <h4>{section.title}</h4>
            {section.sentences.map(sentence)}
          </section>
        ))

  return (
    <article className="kc-rp" aria-label={t`稿 · ${entry.tradeDate}`} data-entry={entry.id} data-state={entry.state}>
      <div className="kc-rp-status" role="status" aria-label={t`稿的状态`}>
        <Led state={LED[entry.state]} label={stateName(entry.state)} />
        <span className="kc-rp-meta">
          {
            {
              draft: t`未生效，接受了才算数 · ${entry.agent}`,
              accepted: t`已生效 · 第 ${entry.version ?? 1} 版 · ${entry.agent}`,
              superseded: t`已被同一天的新稿替下 · ${entry.agent}`,
              rejected: t`已退回 · ${entry.agent}`,
            }[entry.state]
          }
        </span>
        {entry.state === 'draft' && (
          <span className="kc-rp-actions">
            <Button size="sm" variant="primary" onClick={() => host.briefs.act({ type: 'accept', entry: entry.id })}>
              {t`接受`}
            </Button>
            <Button size="sm" onClick={() => host.briefs.act({ type: 'reject', entry: entry.id })}>
              {t`退回`}
            </Button>
          </span>
        )}
      </div>
      {entry.focus && (
        <p className="kc-rp-focus">
          <span className="kc-rp-label">{t`关注方向`}</span>
          <span data-testid="report-focus">{entry.focus}</span>
        </p>
      )}
      <p className="kc-rp-time">
        <span className="kc-rp-label">{t`数据时刻`}</span>
        <span>{time ?? t`没有引用`}</span>
        <span className="kc-rp-drift" role="status" aria-label={t`数据核对`} data-drift={driftState(current)}>
          {current.state === 'checking'
            ? t`正在跟现在的数据核对…`
            : entryDrift(current.cites) === 'changed'
              ? t`数据已更新（${formatMonthDayMinute(current.at, zone)} 核对）：标「数已更新」的句子，现在的数跟写稿时不一样`
              : entryDrift(current.cites) === 'same'
                ? t`数据没变（${formatMonthDayMinute(current.at, zone)} 核对）`
                : t`核对不了：有的数据集现在取不到（没连上或取数失败）`}
        </span>
        {current.state === 'done' && (
          <Button size="sm" onClick={() => setRound((value) => value + 1)}>
            {t`再核对`}
          </Button>
        )}
      </p>
      {body}
      {entry.hidden.length > 0 && (
        <details className="kc-rp-hidden">
          <summary>
            {t`${entry.hidden.length} 句没显示：平台只放引得上数据、句式里没手写数字的句子，这几句没过，点开看各自的原因`}
          </summary>
          <ul>
            {entry.hidden.map((item, index) => (
              <li key={index}>
                {t`「${item.text}」：${item.reasons.map((problem) => renderProblem(problem, i18n)).join(sep)}`}
              </li>
            ))}
          </ul>
        </details>
      )}
      <footer className="kc-rp-footer">
        {fixedFooter().map((line) => (
          <p key={line}>{line}</p>
        ))}
      </footer>
      <div className="kc-rp-actions is-bottom">
        <Button size="sm" onClick={() => void copyText(markdown()).then((ok) => setCopied({ id: entry.id, ok }))}>
          {t`复制 Markdown`}
        </Button>
        <Button size="sm" onClick={() => downloadMarkdown(markdown(), reportFileName(entry))}>
          {t`下载 .md`}
        </Button>
        {onRewrite && entry.module === 'stock' && (
          <Button size="sm" onClick={() => onRewrite(entry.focus ?? null)}>
            {entry.focus ? t`按这份的关注方向重写` : t`重写`}
          </Button>
        )}
        <Button size="sm" variant="danger" onClick={() => host.briefs.act({ type: 'remove', entry: entry.id })}>
          {t`删除`}
        </Button>
        {copied?.id === entry.id && (
          <span className="kc-rp-note" role="status">
            {copied.ok ? t`已复制` : t`没复制上：浏览器不让写剪贴板，用「下载 .md」`}
          </span>
        )}
      </div>
    </article>
  )
}

const driftState = (drift: Drift): string => (drift.state === 'checking' ? 'checking' : entryDrift(drift.cites))
