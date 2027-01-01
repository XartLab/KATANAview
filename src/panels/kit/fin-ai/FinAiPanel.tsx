// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useSelector } from '@tanstack/react-store'
import { cnSecurityOf, periodCoverage, riskWarningOf, type FinCoverage } from '@katanaview/market/cn-fin-analysis'
import { ChevronDown, ChevronUp, Sparkles, X } from 'lucide-react'
import { use, useMemo, useState } from 'react'
import { entriesOf, type FinEntry, type FinEntryState } from '../../../analysis/fin-brief/book'
import { blockDiff } from '../../../analysis/fin-brief/diff'
import { finMarkdown } from '../../../analysis/fin-brief/markdown'
import { coverageNotes, periodOf } from '../../../analysis/fin-brief/notes'
import { finRequest } from '../../../analysis/fin-brief/request'
import type { FinAiProps } from '../../../analysis/fin-brief/slot'
import { financialsAt } from '../../../analysis/financials-model'
import { renderProblem } from '../../../i18n/problem'
import { formatDateTime } from '../../../time/format'
import { useDisplayZone } from '../../../time/use-display-zone'
import { Badges } from '../../../ui/Badges'
import { Button } from '../../../ui/Button'
import { IconButton } from '../../../ui/IconButton'
import { TextInput } from '../../../ui/TextInput'
import { agentReady, askAgent } from '../ask-agent'
import { copyText } from '../export-markdown'
import { usePanelHost } from '../host'
import { useResolvedSymbol } from '../symbol/resolve-symbol'
import { FinAiDialogContext } from './fin-ai-dialog'
import { FinAiReport } from './FinAiReport'
import '../../../styles/fin-ai.css'

// 「AI 财务分析」那一块（#3009，TSP C06）：照 TSP 的 AiAnalysisDialog（2fcd397：弹窗里流式写报告、可复制、最小化、看历史）的功能，
// 按我们的路子做（Z30 早报的「Agent 写稿、平台按引用取数、每句带来源、接受 / 退回」）：
// 1. 生成前先写明这只票看得到哪几期、缺哪几期、应披露的到了没有；「让 Agent 写」把请求放进对话输入框（不自动发，同「问 Agent」）。
// 2. Agent 交的稿收在这里，先是草稿（不算数），接受或退回（可以写理由）。复制成 Markdown（句末脚注写报告期与公告日）。可以收起。
// 3. 历史按（代码，最新报告期）归档；挑一份旧的就并排对比，关注点与风险标「新」「消失」。
// 不放进弹窗：它就在财务表上面，边看表边看稿（TSP 的弹窗盖住了表）。

const STATE_CLASS: Record<FinEntryState, string> = {
  draft: 'is-draft',
  accepted: 'is-accepted',
  superseded: 'is-superseded',
  rejected: 'is-rejected',
}

export function FinAiPanel(props: FinAiProps) {
  const open = useSelector(usePanelHost().briefs.financials.store, (state) => state.open[props.symbol] === true)
  return open ? <Opened {...props} /> : null
}

function Opened({ symbol, rows, date }: FinAiProps) {
  const { t } = useLingui()
  useDisplayZone()
  const host = usePanelHost()
  const openDialog = use(FinAiDialogContext)
  const book = host.briefs.financials
  const resolved = useResolvedSymbol(symbol)
  const name = resolved.state === 'ready' ? (resolved.instrument.name ?? null) : null
  const coverage = useMemo(() => periodCoverage(financialsAt(rows, date).cumulative, date), [rows, date])
  const all = useSelector(book.store, (state) => state.entries)
  const entries = useMemo(() => entriesOf({ entries: all }, symbol), [all, symbol])
  const waiting = useSelector(book.store, (state) => state.waiting[symbol] ?? null)
  const agent = useSelector(host.store, (state) => state.prefs.agent.connected)
  const ready = agent !== null && agent !== 'mcp' && agentReady(host)
  const [collapsed, setCollapsed] = useState(false)
  const [viewing, setViewing] = useState<string | null>(null)
  const [comparing, setComparing] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const shown =
    entries.find((entry) => entry.id === viewing) ?? entries.find((entry) => entry.state !== 'superseded') ?? null
  const base = comparing ? (entries.find((entry) => entry.id === comparing) ?? null) : null
  const security = cnSecurityOf(symbol)
  const risk = riskWarningOf(name)
  const STATES: Record<FinEntryState, string> = {
    draft: t`草稿`,
    accepted: t`已接受`,
    superseded: t`已被替换`,
    rejected: t`已退回`,
  }
  const ask = () => {
    if (!openDialog) return
    if (!ready) return openDialog({ type: 'connections', page: 'agent' })
    const result = askAgent(host, openDialog, finRequest({ symbol, name, coverage }))
    if (result.ok) book.act({ type: 'wait', symbol, name })
  }
  const copy = () => {
    if (!shown) return
    void copyText(finMarkdown(shown, { draft: shown.state === 'draft' })).then((ok) => setCopied(ok))
  }
  const titleOf = (entry: FinEntry) => (entry.latestPeriod ? periodOf(entry.latestPeriod) : t`没有报告期`)
  return (
    <section
      className={`kc-finai${collapsed ? ' is-collapsed' : ''}`}
      aria-label={t`AI 财务分析`}
      data-testid="fin-ai"
      data-state={shown?.state ?? (waiting ? 'waiting' : 'empty')}
    >
      <header className="kc-finai-head">
        <span className="kc-finai-title">
          <Sparkles aria-hidden="true" />
          {t`AI 财务分析`}
        </span>
        <span className="kc-finai-who" title={name ? `${name} ${symbol}` : symbol}>
          {name && <span className="kc-finai-name">{name}</span>}
          <span className="kc-finai-code">{symbol}</span>
          <Badges
            instrument={{
              board: security?.board ?? undefined,
              flags: risk ? [risk] : undefined,
            }}
          />
        </span>
        {shown && (
          <span className={`kc-finai-state ${STATE_CLASS[shown.state]}`} data-testid="fin-ai-state">
            {t`${titleOf(shown)} · ${STATES[shown.state]}`}
          </span>
        )}
        <span className="kc-finai-actions">
          {shown && !collapsed && (
            <Button size="sm" onClick={copy}>
              {copied ? t`已复制` : t`复制`}
            </Button>
          )}
          <IconButton label={collapsed ? t`展开` : t`收起`} onClick={() => setCollapsed((value) => !value)}>
            {collapsed ? <ChevronDown aria-hidden="true" /> : <ChevronUp aria-hidden="true" />}
          </IconButton>
          <IconButton label={t`关掉`} onClick={() => book.act({ type: 'open', symbol, open: false })}>
            <X aria-hidden="true" />
          </IconButton>
        </span>
      </header>
      {!collapsed && (
        <>
          <Coverage coverage={coverage} date={date} />
          <div className="kc-finai-ask">
            <Button variant="primary" size="sm" disabled={!coverage.latest} onClick={ask}>
              {entries.length > 0 ? t`让 Agent 重写` : t`让 Agent 写`}
            </Button>
            <span className="kc-finai-hint" role="status">
              {!coverage.latest
                ? t`还没有已公布的报告，写不了`
                : agent === 'mcp'
                  ? t`MCP 只收发对话，写稿请切换对话助手`
                  : !ready
                    ? t`没连 Agent：点了先去连接`
                    : waiting
                      ? t`请求已放进对话输入框，发出去后 Agent 交的稿收在这里`
                      : t`请求放进对话输入框，你点发送；数由平台按引用取，不由模型写`}
            </span>
          </div>
          {shown && shown.state === 'draft' && !base && <DraftBar entry={shown} />}
          {shown?.state === 'rejected' && shown.reason && (
            <p className="kc-finai-note">{t`退回的理由：${shown.reason}`}</p>
          )}
          {shown && base ? (
            <Compare newer={newerOf(shown, base)} older={olderOf(shown, base)} onExit={() => setComparing(null)} />
          ) : shown ? (
            <FinAiReport resolved={shown} />
          ) : (
            <p className="kc-finai-empty">{t`这只票还没有分析稿。`}</p>
          )}
          {entries.length > 0 && (
            <details className="kc-finai-history">
              <summary>{t`历史 · ${entries.length} 份（按报告期归档）`}</summary>
              <ul>
                {entries.map((entry) => (
                  <li key={entry.id} className={entry.id === shown?.id ? 'is-current' : undefined}>
                    <button type="button" className="kc-finai-history-item" onClick={() => setViewing(entry.id)}>
                      <b>{titleOf(entry)}</b>
                      <span className={`kc-finai-state ${STATE_CLASS[entry.state]}`}>{STATES[entry.state]}</span>
                      <span className="kc-finai-time">{formatDateTime(entry.receivedAt)}</span>
                    </button>
                    {shown && entry.id !== shown.id && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-pressed={entry.id === comparing}
                        onClick={() => setComparing(entry.id === comparing ? null : entry.id)}
                      >
                        {entry.id === comparing ? t`关闭对比` : t`跟它对比`}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
          <p className="kc-finai-disclaimer">{t`AI 生成，仅供参考，不构成投资建议`}</p>
        </>
      )}
    </section>
  )
}

function DraftBar({ entry }: { entry: FinEntry }) {
  const { t, i18n } = useLingui()
  const book = usePanelHost().briefs.financials
  const [reason, setReason] = useState('')
  const [problem, setProblem] = useState<string | null>(null)
  const act = (type: 'accept' | 'reject') => {
    const result = book.act(type === 'accept' ? { type, entry: entry.id } : { type, entry: entry.id, reason })
    setProblem(result.ok ? null : result.problems.map((item) => renderProblem(item, i18n)).join(' '))
  }
  return (
    <div className="kc-finai-draft" role="group" aria-label={t`审稿`}>
      <span className="kc-finai-draft-text">
        {entry.advice > 0
          ? t`草稿接受前不算数，稿里有 ${entry.advice} 处像买卖指令的措辞，已在句上标出`
          : t`草稿：接受前不算数`}
      </span>
      <TextInput
        size="sm"
        aria-label={t`退回的理由（可不写）`}
        placeholder={t`退回的理由（可不写）`}
        value={reason}
        onChange={(event) => setReason(event.target.value)}
      />
      <Button size="sm" onClick={() => act('reject')}>
        {t`退回`}
      </Button>
      <Button size="sm" variant="primary" onClick={() => act('accept')}>
        {t`接受`}
      </Button>
      {problem && (
        <span className="kc-finai-problem" role="alert">
          {problem}
        </span>
      )}
    </div>
  )
}

/** 两份里哪份新：按最新报告期，一样就按收到的时刻。 */
const newerFirst = (a: FinEntry, b: FinEntry) =>
  (a.latestPeriod ?? '') === (b.latestPeriod ?? '')
    ? a.receivedAt >= b.receivedAt
    : (a.latestPeriod ?? '') > (b.latestPeriod ?? '')
const newerOf = (a: FinEntry, b: FinEntry) => (newerFirst(a, b) ? a : b)
const olderOf = (a: FinEntry, b: FinEntry) => (newerFirst(a, b) ? b : a)

function Coverage({ coverage, date }: { coverage: FinCoverage; date: string | null }) {
  const { t } = useLingui()
  const notes = coverageNotes(coverage)
  return (
    <div className="kc-finai-cover" data-testid="fin-ai-coverage">
      <p>
        <b>{date ? t`生成前 · 截至 ${date}` : t`生成前`}</b>
        <span>{notes.present}</span>
      </p>
      {notes.missing && <p className="is-missing">{notes.missing}</p>}
      {notes.extra.map((line) => (
        <p key={line} className="is-extra">
          {line}
        </p>
      ))}
    </div>
  )
}

function Compare({ newer, older, onExit }: { newer: FinEntry; older: FinEntry; onExit: () => void }) {
  const { t } = useLingui()
  useDisplayZone()
  const STATES: Record<FinEntryState, string> = {
    draft: t`草稿`,
    accepted: t`已接受`,
    superseded: t`已被替换`,
    rejected: t`已退回`,
  }
  const diffs = {
    focus: blockDiff(older, newer, 'focus'),
    risks: blockDiff(older, newer, 'risks'),
  }
  const added = diffs.focus.added.size + diffs.risks.added.size
  const removed = diffs.focus.removed.size + diffs.risks.removed.size
  const label = (entry: FinEntry) =>
    [
      entry.latestPeriod ? periodOf(entry.latestPeriod) : '—',
      STATES[entry.state],
      formatDateTime(entry.receivedAt),
    ].join(' · ')
  return (
    <div className="kc-finai-compare" data-testid="fin-ai-compare">
      <div className="kc-finai-compare-bar">
        <span>{t`关注点与风险：新出现 ${added} 条，消失 ${removed} 条`}</span>
        <Button size="sm" onClick={onExit}>
          {t`关闭对比`}
        </Button>
      </div>
      <div className="kc-finai-compare-cols">
        <div className="kc-finai-col" data-side="older">
          <h4>{t`旧 · ${label(older)}`}</h4>
          <FinAiReport resolved={older} diff={{ side: 'older', blocks: diffs }} />
        </div>
        <div className="kc-finai-col" data-side="newer">
          <h4>{t`新 · ${label(newer)}`}</h4>
          <FinAiReport resolved={newer} diff={{ side: 'newer', blocks: diffs }} />
        </div>
      </div>
    </div>
  )
}
