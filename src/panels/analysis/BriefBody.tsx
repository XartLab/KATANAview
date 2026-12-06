// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useState } from 'react'
import type { BriefEntry } from '../../analysis/brief/book'
import type { BriefModule } from '../../analysis/brief/doc'
import { settledAt } from '../../analysis/brief/judge'
import { briefMarkdown } from '../../analysis/brief/markdown'
import type { OpenTable } from '../../analysis/functions'
import { briefToolName } from '../../analysis/tools'
import { renderProblem } from '../../i18n/problem'
import { formatMonthDayMinute } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { TextInput } from '../../ui/TextInput'
import { copyText, downloadMarkdown } from '../kit/export-markdown'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { BriefSentence } from './BriefSentence'
import { normalizeFocus } from '../../analysis/brief/stock'
import { useFocusDraft } from '../kit/report/focus-draft'
import '../../styles/report.css'

// 早报与复盘总结（规格 #1802）：这一天的稿，草稿优先（人要处理的在上面），没有草稿看已接受的那一版。
// 顶上一行写状态（状态灯 + 一句），旁边是这个状态能做的事：草稿「接受 / 改 / 退回」，已接受「改 / 重写」，等 Agent 时「取消」。
// 草稿下面折着「n 句没显示」与原因，给审稿的人看；已接受的稿里只有显示出来的句子。

export function BriefBody({
  module,
  date,
  time,
  ready,
  onAsk,
  onConnect,
  openTable,
}: {
  module: Exclude<BriefModule, 'nextDay'>
  date: string
  time: number
  /** 连着 Agent。 */
  ready: boolean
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
  const [mode, setMode] = useState<'view' | 'edit' | 'reject'>('view')
  const [reason, setReason] = useState('')
  const [focus, setFocus] = useFocusDraft(`${module}:${date}`)
  const mine = entries.filter((entry) => entry.module === module && entry.tradeDate === date)
  const draft = mine.find((entry) => entry.state === 'draft') ?? null
  const accepted = mine.find((entry) => entry.state === 'accepted') ?? null
  const shown = draft ?? accepted
  // 复盘要等那天收盘定稿（北京 15:05）以后才写：之前的数还会变。
  const early = module === 'recap' && time < settledAt(date)
  // 「特别关注的方向」（TSP R03，#2770）：一行、选填；记进稿件库随稿存下，附在请求后面一起发。
  const ask = () => {
    const line = normalizeFocus(focus)
    host.briefs.act({ type: 'ask', module, date, focus: line })
    onAsk(line ? `${t`特别关注的方向：${line}`}\nfocus=${JSON.stringify(line)}` : undefined)
  }
  const askButton = ready ? (
    <span className="kc-rp-ask">
      <TextInput
        size="sm"
        aria-label={t`特别关注的方向`}
        placeholder={t`特别关注的方向（选填）`}
        value={focus}
        disabled={early || waitingAt !== null}
        onChange={(event) => setFocus(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !early && waitingAt === null) ask()
        }}
      />
      <Button size="sm" variant={shown ? undefined : 'primary'} disabled={early || waitingAt !== null} onClick={ask}>
        {shown ? t`重写` : t`让 Agent 写`}
      </Button>
    </span>
  ) : (
    <Button size="sm" onClick={onConnect}>{t`连接 Agent`}</Button>
  )

  if (!loaded) return null
  const waiting = waitingAt !== null && !draft && (
    <div className="kc-an-stack is-row gap-tight" role="status">
      <Led state="on" label={t`等 Agent`} />
      <span className="kc-an-text is-note">{t`请求放进了对话输入框 · ${formatMonthDayMinute(waitingAt, zone)}；在对话里发出，等稿回来点「放进看板」`}</span>
      <Button size="sm" onClick={() => host.briefs.act({ type: 'unwait', module, date })}>
        {t`取消`}
      </Button>
    </div>
  )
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
        {draft ? (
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
              {askButton}
            </>
          )
        )}
      </div>
      {shown.focus && (
        <p className="kc-rp-focus">
          <span className="kc-rp-label">{t`关注方向`}</span>
          <span>{shown.focus}</span>
        </p>
      )}
      {mode === 'reject' && draft && (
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
      <Sections entry={shown} editing={mode === 'edit' && shown === draft} openTable={openTable} />
      <div className="kc-an-stack is-row gap-tight">
        <Button size="sm" onClick={() => void copyText(markdown(shown))}>
          {t`复制 Markdown`}
        </Button>
        <Button size="sm" onClick={() => downloadMarkdown(markdown(shown), `${module}-${date}.md`)}>
          {t`下载 .md`}
        </Button>
      </div>
      {draft && draft.hidden.length > 0 && (
        <details>
          <summary className="kc-an-text is-note">{t`${draft.hidden.length} 句没显示`}</summary>
          <ul>
            {draft.hidden.map((item, index) => (
              <li key={index} className="kc-an-text is-note">
                {t`「${item.text}」：${item.reasons.map((problem) => renderProblem(problem, i18n)).join(t({ message: '；', context: '原因之间的分隔符' }))}`}
              </li>
            ))}
          </ul>
        </details>
      )}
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
