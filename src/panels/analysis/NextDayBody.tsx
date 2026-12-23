// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState, type ReactNode } from 'react'
import { byOrder } from '../../analysis/brief/book'
import { nextDayHistory } from '../../analysis/brief/history'
import { nextTradingDay, score, settledAt } from '../../analysis/brief/judge'
import type { OpenTable } from '../../analysis/functions'
import { renderProblem } from '../../i18n/problem'
import { Button } from '../../ui/Button'
import { Led } from '../../ui/Led'
import { usePanelHost } from '../kit/host'
import { PanelState } from '../kit/PanelState'
import { BriefFocusTag } from './BriefFocusTag'
import { CheckForm } from './CheckForm'
import { CheckRow } from './CheckRow'

// 明日验证（规格 #1802）：格子看的那一天 D 分两段——「今天的验证」是 D 的前一个交易日写、D 收盘后判的；
// 「明天要验证的」是 D 写、下一个交易日判的（Agent 的草稿逐条勾选接受，可改阈值；人也能「手写一条」，写下即生效）。
// 顶上写累计命中（不算事后与无法核对），后面按来源分开写 Agent 与手写（用户 2026-11-12 定第 5 条）。
// 到点（目标日北京 15:05）的条件一显示就判；格子开着时每分钟再看一次。
// readOnly 是历史里只读看的一天（#3014）：不写、不接受，只列那天判的与写下的（没接受的草稿只写个数）；写稿时的关注方向在顶上。

const MINUTE = 60_000

export function NextDayBody({
  date,
  time,
  ready,
  readOnly = false,
  focusField = null,
  onAsk,
  onConnect,
  openTable,
}: {
  date: string
  time: number
  ready: boolean
  /** 历史里只读看这一天。 */
  readOnly?: boolean
  /** 「特别关注」的框（BriefTile 给）：空态里放在「让 Agent 写」上面。 */
  focusField?: ReactNode
  onAsk: (note?: string) => void
  onConnect: () => void
  openTable: OpenTable
}) {
  const { t, i18n } = useLingui()
  const host = usePanelHost()
  const loaded = useSelector(host.briefs.store, (state) => state.ready)
  const checks = useSelector(host.briefs.store, (state) => state.checks)
  const pending = useSelector(host.briefs.store, (state) => state.pending)
  const entries = useSelector(host.briefs.store, (state) => state.entries)
  const waitingAt = useSelector(host.briefs.store, (state) => state.waiting[`nextDay:${date}`] ?? null)
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set())
  const [writing, setWriting] = useState(false)
  const due = checks.some((check) => check.state === 'accepted' && check.result === null)
  useEffect(() => {
    if (!due) return
    void host.briefs.judge()
    const timer = setInterval(() => void host.briefs.judge(), MINUTE)
    return () => clearInterval(timer)
  }, [due, date, host.briefs])

  if (!loaded) return null
  const today = checks.filter((check) => check.target === date && check.state === 'accepted').sort(byOrder)
  const written = checks.filter((check) => check.writtenOn === date && check.state !== 'rejected').sort(byOrder)
  const drafts = written.filter((check) => check.state === 'draft')
  const tomorrow = readOnly ? written.filter((check) => check.state === 'accepted') : written
  const focus = nextDayHistory(entries, checks).find((day) => day.date === date)?.focus ?? null
  const hidden = entries
    .filter((entry) => entry.module === 'nextDay' && entry.tradeDate === date && entry.state === 'draft')
    .flatMap((entry) => entry.hidden)
  const accepted = checks.filter((check) => check.state === 'accepted')
  const { hits, total } = score(accepted)
  const byAgent = score(accepted.filter((check) => check.source === 'agent'))
  const byHand = score(accepted.filter((check) => check.source === 'manual'))
  const writeButton = (
    <Button size="sm" onClick={() => setWriting(true)}>
      {t`手写一条`}
    </Button>
  )
  const next = nextTradingDay(date)

  if (readOnly && today.length === 0 && written.length === 0 && hidden.length === 0)
    return <PanelState title={t`${date} 没有写过验证条件`} />
  if (!readOnly && today.length === 0 && tomorrow.length === 0 && !writing)
    return (
      <PanelState
        title={t`${date} 还没有验证条件`}
        actions={
          <>
            {waitingAt !== null ? null : ready ? (
              <Button size="sm" variant="primary" onClick={() => onAsk()}>
                {t`让 Agent 写`}
              </Button>
            ) : (
              <Button size="sm" onClick={onConnect}>
                {t`连接 Agent`}
              </Button>
            )}
            {writeButton}
          </>
        }
      >
        <p>
          {waitingAt !== null
            ? t`请求放进了对话输入框；在对话里发出，等条件回来点「放进看板」。`
            : t`收盘后写下明天要验证的条件；第二天收盘定稿（15:05）后自动对着数据逐条判，开盘后才接受的不计战绩。`}
        </p>
        {waitingAt === null && focusField}
      </PanelState>
    )

  const choose = (id: string, on: boolean) =>
    setSelected((old) => {
      const set = new Set(old)
      if (on) set.add(id)
      else set.delete(id)
      return set
    })
  const decide = (accept: boolean, ids: string[]) => {
    if (ids.length === 0) return
    host.briefs.act({ type: accept ? 'acceptChecks' : 'rejectChecks', ids })
    setSelected(new Set())
  }
  const chosen = drafts.filter((check) => selected.has(check.id)).map((check) => check.id)

  return (
    <>
      {/* 战绩是累计的，不是那一天的：历史里只读看一天时不写，免得当成那天的成绩。 */}
      {!readOnly && (
        <div className="kc-an-stack is-row gap-tight" role="status" aria-label={t`战绩`}>
          <span className="kc-an-text is-note">{t`命中`}</span>
          <span className="kc-an-headline-value">{`${hits} / ${total}`}</span>
          <span className="kc-an-text is-note">
            {t`Agent ${byAgent.hits} / ${byAgent.total} · 手写 ${byHand.hits} / ${byHand.total}`}
          </span>
        </div>
      )}
      {focus && <BriefFocusTag focus={focus} />}
      {today.length > 0 && (
        <section className="kc-an-stack is-column gap-tight" aria-label={t`今天的验证`}>
          <h3 className="kc-an-text is-title">{t`今天的验证（前一交易日写）`}</h3>
          {time < settledAt(date) && today.every((check) => check.result === null) && (
            <p className="kc-an-text is-note">{t`${date} 收盘定稿（15:05）后判。`}</p>
          )}
          {today.map((check) => (
            <CheckRow key={check.id} entry={check} pending={pending[check.id]} openTable={openTable} />
          ))}
        </section>
      )}
      <section className="kc-an-stack is-column gap-tight" aria-label={t`明天要验证的`}>
        <div className="kc-an-stack is-row gap-tight">
          <h3 className="kc-an-text is-title">{t`明天要验证的（${next}）`}</h3>
          {!writing && !readOnly && writeButton}
        </div>
        {writing && !readOnly && <CheckForm date={date} onDone={() => setWriting(false)} />}
        {readOnly && drafts.length > 0 && (
          <p className="kc-an-text is-note">{t`另有 ${drafts.length} 条草稿没接受，不判。`}</p>
        )}
        {!readOnly && drafts.length > 0 && (
          <div className="kc-an-stack is-row gap-tight">
            <Led state="warn" label={t`草稿`} />
            <span className="kc-an-text is-note">{t`${drafts.length} 条草稿 · ${drafts[0].agent} · 未生效`}</span>
            <Button size="sm" variant="primary" disabled={chosen.length === 0} onClick={() => decide(true, chosen)}>
              {t`接受所选`}
            </Button>
            <Button
              size="sm"
              onClick={() =>
                decide(
                  true,
                  drafts.map((check) => check.id),
                )
              }
            >
              {t`全部接受`}
            </Button>
            <Button size="sm" disabled={chosen.length === 0} onClick={() => decide(false, chosen)}>
              {t`退回所选`}
            </Button>
          </div>
        )}
        {tomorrow.map((check) =>
          readOnly ? (
            <CheckRow key={check.id} entry={check} pending={pending[check.id]} openTable={openTable} />
          ) : (
            <CheckRow
              key={check.id}
              entry={check}
              selected={selected.has(check.id)}
              onSelect={(on) => choose(check.id, on)}
              onThreshold={(value) => host.briefs.act({ type: 'setThreshold', id: check.id, value })}
              pending={pending[check.id]}
              openTable={openTable}
            />
          ),
        )}
        {tomorrow.length === 0 && !writing && drafts.length === 0 && (
          <p className="kc-an-text is-note">{t`还没有明天要验证的条件。`}</p>
        )}
        {hidden.length > 0 && (
          <details>
            <summary className="kc-an-text is-note">{t`${hidden.length} 条没收`}</summary>
            <ul>
              {hidden.map((item, index) => (
                <li key={index} className="kc-an-text is-note">
                  {t`「${item.text}」：${item.reasons.map((problem) => renderProblem(problem, i18n)).join(t({ message: '；', context: '原因之间的分隔符' }))}`}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
    </>
  )
}
