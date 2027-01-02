// SPDX-License-Identifier: AGPL-3.0-only
// Pine 策略的「换一段再验」折叠区：固定参数在不重叠历史区间重跑，与原区间并排对比（#3990）。
import { useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { now } from '../../connections/clock'
import { formatDate, formatDateTime } from '../../time/format'
import { useDisplayZone } from '../../time/use-display-zone'
import { Button } from '../../ui/Button'
import { barMs, MAX_SPAN_BARS, recentSpan, spanBars } from '../kit/order/backtest-setup'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { SpanPicker } from './BacktestSpanBar'
import { CompareCurves } from './CompareCurves'
import { useRunCostText } from './CostLine'
import { LeverageText } from './LeverageText'
import { checkedCount, closing, overlapOf, type Span } from './proof-model'
import { ProofSides, ProofVerdict } from './ProofView'
import { pineProofPlan, pineProofSignature, usePineProof, usePineUsed, verifyPine } from './pine-proof-store'

const DAY = 86_400_000

export function PineProofView({ run, onClose }: { run: StrategyRun; onClose: () => void }) {
  const { t } = useLingui()
  const zone = useDisplayZone()
  const costText = useRunCostText()
  const proof = usePineProof(run)
  const used = usePineUsed(run)
  const [picking, setPicking] = useState(false)
  const latest = recentSpan(pineProofPlan(run, now())?.frame ?? 'D', 1, now()).to
  const plan = pineProofPlan(run, latest)
  const sig = pineProofSignature(run)
  const defaultSpan = plan ? (plan.later ?? plan.earlier) : null
  const fallbackSpan = plan && defaultSpan === plan.later ? plan.earlier : null

  const startedRef = useRef<string | null>(null)
  useEffect(() => {
    if (proof || !defaultSpan || startedRef.current === sig) return
    startedRef.current = sig
    void verifyPine(run, defaultSpan, undefined, fallbackSpan)
  }, [proof, run, defaultSpan, fallbackSpan, sig])

  if (!plan) return null
  const { frame, base, earlier, later } = plan
  const activeSpan = proof?.span ?? defaultSpan
  if (!activeSpan) return null

  const coarse = barMs(frame) >= DAY
  const when = (time: number) => (coarse ? formatDate(time, zone) : formatDateTime(time, zone).slice(0, 16))
  const range = ({ from, to }: Span) => t`${when(from)} 至 ${when(to)}`
  const start = (next: Span) => {
    setPicking(false)
    void verifyPine(run, next)
  }
  const same = (a: Span | null) => a !== null && a.from === activeSpan.from && a.to === activeSpan.to
  const seen = checkedCount(closing(activeSpan, frame), used)
  const wholeDays =
    activeSpan.to - activeSpan.from < 2 * DAY
      ? activeSpan
      : activeSpan.from > base.to
        ? { from: activeSpan.from + DAY, to: activeSpan.to }
        : { from: activeSpan.from, to: activeSpan.to - DAY }

  const status = proof?.status ?? { kind: 'loading' as const, bars: 0 }

  return (
    <section className="kc-opt-chosen" aria-label={t`换一段再验`}>
      <div className="kc-backtest-bar">
        <strong>{t`换一段再验`}</strong>
        <span className="kc-backtest-summary" data-testid="pine-proof-span">
          {range(status.kind === 'done' ? status.after.figures : activeSpan)}
        </span>
        {later && (
          <Button size="sm" aria-pressed={same(later)} disabled={same(later)} onClick={() => start(later)}>
            {t`后面一段`}
          </Button>
        )}
        {earlier && (
          <Button size="sm" aria-pressed={same(earlier)} disabled={same(earlier)} onClick={() => start(earlier)}>
            {t`前面一段`}
          </Button>
        )}
        <Button size="sm" aria-expanded={picking} onClick={() => setPicking(!picking)}>{t`自己选日期`}</Button>
        <Button size="sm" onClick={onClose}>{t`收起`}</Button>
        {status.kind === 'loading' && (
          <span role="status">
            {status.bars > 0 ? t`正在跑，取到 ${status.bars.toLocaleString('en-US')} 根` : t`正在跑…`}
          </span>
        )}
      </div>
      {picking && (
        <SpanPicker
          key={`${activeSpan.from}:${activeSpan.to}`}
          zone={zone}
          span={{ ...wholeDays, days: null }}
          limit={(days) => spanBars(run.symbol, frame, days) <= MAX_SPAN_BARS}
          latest={recentSpan(frame, 1, now()).to}
          submit={t`按这段验`}
          blocked={(next) => {
            const hit = overlapOf(closing(next, frame), plan.used.spans)
            return hit && t`这段跟挑参数用过的 ${range(hit)} 重叠，选它之前或之后的日期。`
          }}
          onApply={start}
          onCancel={() => setPicking(false)}
        />
      )}
      {status.kind === 'error' && <p role="alert">{t`没验成：${status.message}`}</p>}
      {status.kind === 'done' && (
        <>
          <ProofVerdict before={status.before.figures} after={status.after.figures} />
          <p className="kc-backtest-note" data-testid="pine-proof-leverage">
            {t`挑参数那段`} <LeverageText leverage={status.before.figures.leverage} />
            {' · '}
            {t`新的一段`} <LeverageText leverage={status.after.figures.leverage} />
          </p>
          <ProofSides before={status.before.figures} after={status.after.figures} />
          <CompareCurves
            label={t`两段的净值曲线`}
            lines={[
              { id: 'before', name: t`挑参数那段`, points: status.before.curve },
              { id: 'after', name: t`新的一段`, points: status.after.curve },
            ]}
          />
          {(costText(run).text || seen > 1) && (
            <p className="kc-backtest-note" data-testid="pine-proof-costs">
              {costText(run).text && (
                <>
                  {t`两段同一套成本：`}
                  {costText(run).text}
                </>
              )}
              {seen > 1 && ` ${t`这段已验 ${seen} 组，再用它挑就不是样本外了。`}`}
            </p>
          )}
        </>
      )}
    </section>
  )
}
