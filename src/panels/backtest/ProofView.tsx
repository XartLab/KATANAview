// SPDX-License-Identifier: AGPL-3.0-only
import { MIN_SAMPLE_TRADES } from '@katanaview/market/backtest-stats'
import type { Instrument } from '@katanaview/market/instruments'
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { now } from '../../connections/clock'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { ashareRun } from '../kit/market/ashare-constraints'
import { percent, signed } from '../kit/number-text'
import { barMs, MAX_SPAN_BARS, recentSpan, spanBars } from '../kit/order/backtest-setup'
import { ListTable, type ListColumn } from '../kit/table/ListTable'
import { SpanPicker } from './BacktestSpanBar'
import { CompareCurves } from './CompareCurves'
import { fundingLeftOut, useRunCostText } from './CostLine'
import { LeverageText, useRuinText } from './LeverageText'
import { useOptimize, useUsedSpans, type OptimizeJob } from './optimize-store'
import {
  checkedCount,
  closing,
  frameOf,
  freshSpans,
  overlapOf,
  verdictOf,
  type Figures,
  type Span,
} from './proof-model'
import { verify } from './proof-store'

// 换一段再验：选中的那组参数固定不动，在没参与挑选的另一段历史上再跑一次，两段并排。做法的出处见 proof-model.ts。

const DAY = 86_400_000
const points = (value: number) => (value * 100).toFixed(2)

function useProofPlan(job: OptimizeJob) {
  const used = useUsedSpans(job.run)
  const frame = frameOf(job.run)
  if (frame === null) return null
  const { bars } = job.request
  const base = { from: bars[0]!.time, to: bars.at(-1)!.time }
  return { frame, used, ...freshSpans(base, used.spans, frame, recentSpan(frame, 1, now()).to) }
}

/** 一点就跑：先用挨着的后面一段（更新的行情），不够长就用前面一段。 */
export function ProofButton({
  runKey,
  job,
  at,
  instrument,
}: {
  runKey: string
  job: OptimizeJob
  at: number
  instrument: Instrument | null
}) {
  const { t } = useLingui()
  const { proof } = useOptimize(runKey)
  const plan = useProofPlan(job)
  const span = plan && (plan.later ?? plan.earlier)
  if (proof?.at === at) return null
  return (
    <Button
      size="sm"
      disabled={!span}
      title={
        plan
          ? t({ message: '参数不动，拿没参与挑选的一段历史再跑一次', context: 'tooltip' })
          : t({ message: '这种柱从逐笔成交建，取不到别的历史', context: 'tooltip' })
      }
      onClick={() => span && void verify(runKey, at, span, ashareOf(job, instrument))}
    >{t`换一段再验`}</Button>
  )
}

const ashareOf = (job: OptimizeJob, instrument: Instrument | null) => (times: readonly number[]) =>
  ashareRun(instrument, times, true, job.run.basis?.adjust !== 'none').request

export function ProofView({
  runKey,
  job,
  at,
  instrument,
}: {
  runKey: string
  job: OptimizeJob
  at: number
  instrument: Instrument | null
}) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const costText = useRunCostText()
  const { proof } = useOptimize(runKey)
  const plan = useProofPlan(job)
  const [picking, setPicking] = useState(false)
  const box = useRef<HTMLElement>(null)
  // 刚点了验，结果多半在屏幕下面：滚过去。切页签回来时已经跑完的不动。
  const watched = useRef(false)
  const kind = proof?.at === at ? proof.status.kind : null
  useEffect(() => {
    if (kind === 'loading') watched.current = true
    if (kind !== null && watched.current) box.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
    if (kind !== 'loading') watched.current = false
  }, [kind])
  if (!plan || proof?.at !== at) return null
  const { frame, used, earlier, later } = plan
  const { span, status } = proof
  const coarse = barMs(frame) >= DAY
  const when = (time: number) => (coarse ? formatDate(time, zone) : formatDateTime(time, zone).slice(0, 16))
  const range = ({ from, to }: Span) => t`${when(from)} 至 ${when(to)}`
  const run = (next: Span) => {
    setPicking(false)
    void verify(runKey, at, next, ashareOf(job, instrument))
  }
  const same = (a: Span | null) => a !== null && a.from === span.from && a.to === span.to
  const seen = checkedCount(closing(span, frame), used)
  // 日期按整天选：挨着挑选那段的那一天多半一半用过，先让开。
  const wholeDays =
    span.to - span.from < 2 * DAY
      ? span
      : span.from > job.request.bars.at(-1)!.time
        ? { from: span.from + DAY, to: span.to }
        : { from: span.from, to: span.to - DAY }
  return (
    <section ref={box} className="kc-opt-chosen" aria-label={t`换一段再验`}>
      <div className="kc-backtest-bar">
        <strong>{t`换一段再验`}</strong>
        <span className="kc-backtest-summary" data-testid="proof-span">
          {range(status.kind === 'done' ? status.after.figures : span)}
        </span>
        {later && (
          <Button size="sm" aria-pressed={same(later)} disabled={same(later)} onClick={() => run(later)}>
            {t`后面一段`}
          </Button>
        )}
        {earlier && (
          <Button size="sm" aria-pressed={same(earlier)} disabled={same(earlier)} onClick={() => run(earlier)}>
            {t`前面一段`}
          </Button>
        )}
        <Button size="sm" aria-expanded={picking} onClick={() => setPicking(!picking)}>{t`自己选日期`}</Button>
        {status.kind === 'loading' && (
          <span role="status">
            {status.bars > 0 ? t`正在跑，取到 ${status.bars.toLocaleString('en-US')} 根` : t`正在跑…`}
          </span>
        )}
      </div>
      {picking && (
        <SpanPicker
          key={`${span.from}:${span.to}`}
          zone={zone}
          span={{ ...wholeDays, days: null }}
          limit={(days) => spanBars(job.run.symbol, frame, days) <= MAX_SPAN_BARS}
          latest={recentSpan(frame, 1, now()).to}
          submit={t`按这段验`}
          blocked={(next) => {
            const hit = overlapOf(closing(next, frame), used.spans)
            return hit && t`这段跟挑参数用过的 ${range(hit)} 重叠，选它之前或之后的日期。`
          }}
          onApply={run}
          onCancel={() => setPicking(false)}
        />
      )}
      {status.kind === 'error' && <p role="alert">{t`没验成：${status.message}`}</p>}
      {status.kind === 'done' && (
        <>
          <Verdict before={status.before.figures} after={status.after.figures} />
          <p className="kc-backtest-note" data-testid="proof-leverage">
            {t`挑参数那段`} <LeverageText leverage={status.before.figures.leverage} />
            {' · '}
            {t`新的一段`} <LeverageText leverage={status.after.figures.leverage} />
          </p>
          <Sides before={status.before.figures} after={status.after.figures} />
          <CompareCurves
            label={t`两段的净值曲线`}
            lines={[
              { id: 'before', name: t`挑参数那段`, points: status.before.curve },
              { id: 'after', name: t`新的一段`, points: status.after.curve },
            ]}
          />
          <p className="kc-backtest-note" data-testid="proof-costs">
            {t`两段同一套成本：`}
            {
              costText(
                status.funding === 'failed'
                  ? { ...job.run, costs: job.run.costs && { ...job.run.costs, funding: 'failed' } }
                  : status.funding === 'short' || job.dropped
                    ? fundingLeftOut(job.run)
                    : { ...job.run, status: { kind: 'running' } },
              ).text
            }
            {status.funding !== 'same' && t`。一段资金费缺失，两段都没算。`}
            {job.dropped && t`。优化那批的整段没算资金费，两段也都不算。`}
            {seen > 1 && ` ${t`这段已验 ${seen} 组，再用它挑就不是样本外了。`}`}
          </p>
        </>
      )}
    </section>
  )
}

function Verdict({ before, after }: { before: Figures; after: Figures }) {
  const { t } = useLingui()
  const verdict = verdictOf(before, after)
  const ruinText = useRuinText()
  const [ruinBefore, ruinAfter] = [ruinText(before), ruinText(after)]
  const text = () => {
    switch (verdict.kind) {
      case 'lossBefore':
        return t`挑参数那段本来就不赚钱。`
      case 'none':
        return t`新的一段一笔都没平仓，看不出好坏。`
      case 'lost':
        return t`换一段就亏了：收益从 ${percent(before.returnRate)} 变成 ${percent(after.returnRate)}。`
      case 'few':
        return t`新段只有 ${after.trades} 笔平仓，不到 ${MIN_SAMPLE_TRADES} 笔，看不出好坏。`
      case 'worse':
        return t`换一段还赚，但平均每天只赚到原来的 ${Math.round(verdict.keep * 100)}%。`
      case 'held':
        return t`换一段没变差，平均每天赚到原来的 ${Math.round(verdict.keep * 100)}%。`
    }
  }
  return (
    <p className="kc-bt-verdict" data-verdict={verdict.kind} data-testid="proof-verdict">
      {text()}
      {ruinBefore && ` ${t`挑参数那段 ${ruinBefore}。`}`}
      {ruinAfter && ` ${t`新的一段 ${ruinAfter}。`}`}
    </p>
  )
}

type Row = { id: string; label: string; cells: Record<'rate' | 'daily' | 'dd' | 'trades' | 'avg', string> }

function Sides({ before, after }: { before: Figures; after: Figures }) {
  const { t } = useLingui()
  const row = (id: string, label: string, of: Figures): Row => ({
    id,
    label,
    cells: {
      rate: percent(of.returnRate),
      daily: percent(of.daily),
      dd: percent(of.drawdownRate),
      trades: String(of.trades),
      avg: of.avgTrade === null ? '—' : signed(of.avgTrade),
    },
  })
  const gap = (value: number) => t`${`${value > 0 ? '+' : ''}${points(value)}`} 个点`
  // 回撤是负数，写正负号看不出是变好还是变坏。
  const deeper = before.drawdownRate - after.drawdownRate
  const count = after.trades - before.trades
  const days = (of: Figures) => (of.days < 10 ? of.days.toFixed(1) : String(Math.round(of.days)))
  const rows: Row[] = [
    row('before', t`挑参数那段 · ${days(before)} 天`, before),
    row('after', t`新的一段 · ${days(after)} 天`, after),
    {
      id: 'delta',
      label: t`差多少`,
      cells: {
        rate: gap(after.returnRate - before.returnRate),
        daily: gap(after.daily - before.daily),
        dd: deeper > 0 ? t`深 ${points(deeper)} 个点` : t`浅 ${points(-deeper)} 个点`,
        trades: count > 0 ? `+${count}` : String(count),
        avg: before.avgTrade === null || after.avgTrade === null ? '—' : signed(after.avgTrade - before.avgTrade),
      },
    },
  ]
  const column = (id: keyof Row['cells'], label: string, width = 76): ListColumn<Row> => ({
    id,
    label,
    width,
    align: 'end',
    text: (item) => item.cells[id],
  })
  return (
    <ListTable
      label={t`两段对比`}
      rows={rows}
      rowId={(item) => item.id}
      columns={[
        { id: 'label', label: t`哪一段`, width: 138, text: (item) => item.label },
        column('rate', t`收益率`),
        column('daily', t`平均每天`),
        column('dd', t`最大回撤`, 90),
        column('trades', t`平仓笔数`),
        column('avg', t`每笔平均`),
      ]}
    />
  )
}

export { Verdict as ProofVerdict, Sides as ProofSides }
