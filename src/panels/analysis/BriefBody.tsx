// SPDX-License-Identifier: AGPL-3.0-only
import { Trans, useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useMemo, useState, type ReactNode } from 'react'
import type { BriefEntry } from '../../analysis/brief/book'
import type { BriefModule } from '../../analysis/brief/doc'
import { shownOf } from '../../analysis/brief/history'
import { settledAt } from '../../analysis/brief/judge'
import { briefMarkdown } from '../../analysis/brief/markdown'
import type { OpenTable } from '../../analysis/functions'
import { briefToolName } from '../../analysis/tools'
import { adviceMarker } from '../../analysis/trade-advice'
import { SegmentsView } from '../../analysis/views/SegmentsView'
import { renderProblem } from '../../i18n/problem'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { MarkCounter } from '../../ui/MarkCounter'
import { TextInput } from '../../ui/TextInput'
import { copyText, downloadMarkdown } from '../kit/export-markdown'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { BriefFocusTag } from './BriefFocusTag'
import { BriefSentence } from './BriefSentence'

// 早报与复盘总结（规格 #1802）：这一天的稿，草稿优先（人要处理的在上面），没有草稿看已接受的那一版。
// 顶上一行写状态（状态灯 + 一句），旁边是这个状态能做的事：草稿「接受 / 改 / 退回」，已接受「改 / 重写」，等 Agent 时「取消」。
// 草稿下面折着「n 句没显示」与原因，给审稿的人看；已接受的稿里只有显示出来的句子。
// 像买卖指令的措辞（#2793，TSP H08）：句子上标出、悬停写理由，审稿条下面一行写个数、点它依次定位；只是提醒，不拦「接受」。
// 写稿时的关注方向（#3014）在状态行下面一行。「特别关注」的框：空态里放在「让 Agent 写」上面（先填再点）；
// 有稿时不常驻（读稿时不占地方、不跟稿头的方向重复），点「重写」才展开成一行：框（默认是这一天的方向）+「重写」「取消」。
// readOnly 是历史里只读看的一天：只有状态、稿与复制 / 下载，退回的稿也照样看。

export function BriefBody({
  module,
  date,
  time,
  ready,
  readOnly = false,
  focusField = null,
  onAsk,
  onConnect,
  openTable,
}: {
  module: Exclude<BriefModule, 'nextDay'>
  date: string
  time: number
  /** 连着 Agent。 */
  ready: boolean
  /** 历史里只读看这一天。 */
  readOnly?: boolean
  /** 「特别关注」的框（BriefTile 给；没连 Agent 或只读时没有）。 */
  focusField?: ReactNode
  /** 请 Agent 写；note 是附在请求后面的一句（退回的理由）。 */
  onAsk: (note?: string) => void
  onConnect: () => void
  openTable: OpenTable
}) {
  const { t, i18n } = useLingui()
  const zone = useDisplayZone()
  const host = usePanelHost()
  const entries = useSelector(host.briefs.store, (state) => state.entries)
  const loaded = useSelector(host.briefs.store, (state) => state.ready)
  const waitingAt = useSelector(host.briefs.store, (state) => state.waiting[`${module}:${date}`] ?? null)
  const [mode, setMode] = useState<'view' | 'edit' | 'reject' | 'rewrite'>('view')
  const [reason, setReason] = useState('')
  // oxlint-disable-next-line react-hooks/exhaustive-deps -- i18n.locale 不在函数里读，只用来在切了语言时重算理由
  const marks = useMemo(() => adviceMarker(i18n), [i18n, i18n.locale])
  const mine = entries.filter((entry) => entry.module === module && entry.tradeDate === date)
  const draft = mine.find((entry) => entry.state === 'draft') ?? null
  const accepted = mine.find((entry) => entry.state === 'accepted') ?? null
  const shown = readOnly ? (shownOf(mine) ?? null) : (draft ?? accepted)
  // 复盘要等那天收盘定稿（北京 15:05）以后才写：之前的数还会变。
  const early = module === 'recap' && time < settledAt(date)
  const askButton = ready ? (
    <Button
      size="sm"
      variant={shown ? undefined : 'primary'}
      disabled={early || waitingAt !== null}
      // 有稿时先展开「特别关注」的框，改好方向再在那一行点「重写」。
      onClick={() => (shown && focusField ? setMode('rewrite') : onAsk())}
    >
      {shown ? t`重写` : t`让 Agent 写`}
    </Button>
  ) : (
    <Button size="sm" onClick={onConnect}>{t`连接 Agent`}</Button>
  )

  if (!loaded) return null
  const waiting = !readOnly && waitingAt !== null && !draft && (
    <div className="kc-an-stack is-row gap-tight" role="status">
      <Led state="on" label={t`等 Agent`} />
      <span className="kc-an-text is-note">{t`请求放进了对话输入框 · ${formatMonthDayMinute(waitingAt, zone)}；在对话里发出，等稿回来点「放进看板」`}</span>
      <Button size="sm" onClick={() => host.briefs.act({ type: 'unwait', module, date })}>
        {t`取消`}
      </Button>
    </div>
  )
  if (!shown && readOnly) return <PanelState title={t`${date} 没有存过稿`} />
  if (!shown)
    return (
      <>
        {waiting}
        <PanelState title={t`${date} 还没有稿`} actions={waiting ? undefined : askButton}>
          <p>
            {early
              ? t`收盘定稿（15:05）以后可以让 Agent 写。稿里每句都带来源，要你接受才生效。`
              : ready
                ? t`让 Agent 用这一天的数据写；稿里每句都带来源，要你接受才生效。`
                : t`连接 Agent 后让它写；稿里每句都带来源，要你接受才生效。`}
          </p>
          {!waiting && focusField}
        </PanelState>
      </>
    )

  const act = (result: ReturnType<typeof host.briefs.act>) => {
    if (result.ok) setMode('view')
    return result
  }
  const markdown = (entry: BriefEntry) =>
    briefMarkdown({
      title: `${briefToolName(module)} · ${date}`,
      sections: entry.sections,
      cites: entry.cites,
      hidden: entry.hidden.length,
      focus: entry.focus,
    })
  const reject = (rewrite: boolean) => {
    if (!draft) return
    act(host.briefs.act({ type: 'reject', entry: draft.id, reason }))
    if (rewrite && reason.trim()) {
      const text = reason.trim()
      onAsk(t`上一份稿退回了，理由：${text}。请照这个改了重写。`)
    }
    setReason('')
  }

  return (
    <>
      {waiting}
      <div className="kc-an-stack is-row gap-tight" role="status" aria-label={t`稿的状态`}>
        {readOnly ? (
          <ReadOnlyState entry={shown} />
        ) : draft ? (
          <>
            <Led state="warn" label={t`草稿`} />
            <span className="kc-an-text is-note">{t`草稿 · ${draft.agent} · 未生效`}</span>
            {mode === 'view' && (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => act(host.briefs.act({ type: 'accept', entry: draft.id }))}
                >
                  {t`接受`}
                </Button>
                <Button size="sm" onClick={() => setMode('edit')}>
                  {t`改`}
                </Button>
                <Button size="sm" onClick={() => setMode('reject')}>
                  {t`退回`}
                </Button>
              </>
            )}
            {mode === 'edit' && (
              <Button size="sm" onClick={() => setMode('view')}>
                {t`改完了`}
              </Button>
            )}
          </>
        ) : (
          accepted && (
            <>
              <Led state="ok" label={t`已接受`} />
              <span className="kc-an-text is-note">
                {t`已接受 · ${formatMonthDayMinute(accepted.acceptedAt ?? accepted.receivedAt, zone)} · 第 ${accepted.version ?? 1} 版 · ${accepted.agent}`}
              </span>
              <Button
                size="sm"
                onClick={() => {
                  if (host.briefs.act({ type: 'revise', entry: accepted.id }).ok) setMode('edit')
                }}
              >
                {t`改`}
              </Button>
              {mode !== 'rewrite' && askButton}
            </>
          )
        )}
      </div>
      {!readOnly && mode === 'rewrite' && accepted && !draft && (
        <div className="kc-brief-rewrite">
          {focusField}
          <span className="kc-brief-bar-actions">
            <Button
              size="sm"
              variant="primary"
              disabled={early || waitingAt !== null}
              onClick={() => {
                setMode('view')
                onAsk()
              }}
            >
              {t`重写`}
            </Button>
            <Button size="sm" onClick={() => setMode('view')}>
              {t`取消`}
            </Button>
          </span>
        </div>
      )}
      {shown.focus && <BriefFocusTag focus={shown.focus} />}
      <MarkCounter
        key={shown.id}
        scope=".kc-board-tile"
        summary={(count) =>
          shown === draft ? t`稿里有 ${count} 处像买卖指令的措辞，接受前看一眼` : t`稿里有 ${count} 处像买卖指令的措辞`
        }
      />
      {!readOnly && mode === 'reject' && draft && (
        <div className="kc-an-stack is-row gap-tight">
          <TextInput
            size="sm"
            aria-label={t`退回的理由`}
            placeholder={t`理由（可不写）`}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
          <Button size="sm" variant="danger" onClick={() => reject(false)}>
            {t`退回`}
          </Button>
          <Button size="sm" disabled={!reason.trim() || !ready} onClick={() => reject(true)}>
            {t`退回并让它重写`}
          </Button>
          <Button size="sm" onClick={() => setMode('view')}>
            {t`取消`}
          </Button>
        </div>
      )}
      {/* 只读（历史里的一天）一律不能改句子、删句子，就算那天是草稿。 */}
      <Sections entry={shown} editing={!readOnly && mode === 'edit' && shown === draft} openTable={openTable} />
      <div className="kc-an-stack is-row gap-tight">
        <Button size="sm" onClick={() => void copyText(markdown(shown))}>
          {t`复制 Markdown`}
        </Button>
        <Button size="sm" onClick={() => downloadMarkdown(markdown(shown), `${module}-${date}.md`)}>
          {t`下载 .md`}
        </Button>
      </div>
      {shown.state !== 'accepted' && shown.hidden.length > 0 && (
        <details>
          <summary className="kc-an-text is-note">{t`${shown.hidden.length} 句没显示`}</summary>
          <ul>
            {shown.hidden.map((item, index) => {
              const why = item.reasons
                .map((problem) => renderProblem(problem, i18n))
                .join(t({ message: '；', context: '原因之间的分隔符' }))
              return (
                <li key={index} className="kc-an-text is-note">
                  <Trans>
                    「<SegmentsView segments={[{ text: item.text, value: false }]} marks={marks} />
                    」：{why}
                  </Trans>
                </li>
              )
            })}
          </ul>
        </details>
      )}
    </>
  )
}

/** 历史里一天的状态行：只写状态，不给接受、改、退回。 */
function ReadOnlyState({ entry }: { entry: BriefEntry }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  if (entry.state === 'draft')
    return (
      <>
        <Led state="warn" label={t`草稿`} />
        <span className="kc-an-text is-note">{t`草稿 · ${entry.agent} · 没接受过`}</span>
      </>
    )
  if (entry.state === 'rejected') {
    const when = formatMonthDayMinute(entry.closedAt ?? entry.receivedAt, zone)
    return (
      <>
        <Led state="off" bare label={t`已退回`} />
        <span className="kc-an-text is-note">
          {entry.reason
            ? t`已退回 · ${when} · ${entry.agent} · 理由：${entry.reason}`
            : t`已退回 · ${when} · ${entry.agent}`}
        </span>
      </>
    )
  }
  return (
    <>
      <Led state="ok" label={t`已接受`} />
      <span className="kc-an-text is-note">
        {t`已接受 · ${formatMonthDayMinute(entry.acceptedAt ?? entry.receivedAt, zone)} · 第 ${entry.version ?? 1} 版 · ${entry.agent}`}
      </span>
    </>
  )
}

function Sections({ entry, editing, openTable }: { entry: BriefEntry; editing: boolean; openTable: OpenTable }) {
  const host = usePanelHost()
  return entry.sections.map((section, index) => (
    <section key={`${section.title}-${index}`} className="kc-an-stack is-column gap-tight">
      <h3 className="kc-an-text is-title">{section.title}</h3>
      {section.sentences.map((sentence) => (
        <BriefSentence
          key={sentence.id}
          sentence={sentence}
          cites={entry.cites}
          editing={editing}
          openTable={openTable}
          onSave={(text) => host.briefs.act({ type: 'editSentence', entry: entry.id, sentence: sentence.id, text })}
          onRemove={() => host.briefs.act({ type: 'removeSentence', entry: entry.id, sentence: sentence.id })}
        />
      ))}
    </section>
  ))
}
