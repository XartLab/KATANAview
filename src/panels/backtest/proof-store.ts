// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { Bar } from '@katanaview/chart'
import { toBacktest } from '../../analysis/pine/strategy'
import { rerunPineStrategy } from '../../analysis/pine/study'
import {
  research,
  type AshareConstraints,
  type BacktestRequest,
  type BacktestResult,
} from '../../connections/sources/research'
import { sourceById } from '../../connections/sources/sources'
import { loadSpanBars } from '../kit/order/backtest-bars'
import { loadFunding } from '../kit/order/funding-history'
import { pineComboInputs } from './optimize-model'
import { optimizeEntry, recordUsed, updateOptimize, usedSpans, wholeRequest, type OptimizeJob } from './optimize-store'
import {
  closing,
  curveOf,
  figuresOf,
  frameOf,
  overlapOf,
  spanOf,
  type Proof,
  type Segment,
  type Span,
} from './proof-model'

const fail = (message: string): never => {
  throw new Error(message)
}

async function backtest(request: BacktestRequest, signal: AbortSignal): Promise<BacktestResult> {
  const reply = await research.backtest(request, signal)
  if (reply.ok) return reply.value
  return fail(reply.reason === 'absent' ? t`没连上本机服务。` : reply.message)
}

/**
 * 拿第 at 组参数在 span 上再跑一次：请求是优化那次的原样，只换 K 线，成本、离场规则、本金都不动。
 * 资金费有一段算不了，两段都改成不算，才是同一套成本。
 */
export async function verify(
  key: string,
  at: number,
  span: Span,
  /** A 股的涨跌幅按日期分段，换了行情要重取一份。 */
  ashareFor: (times: readonly number[]) => AshareConstraints | null,
): Promise<void> {
  const { job, proof: last } = optimizeEntry(key)
  const frame = job && frameOf(job.run)
  if (!job || !frame || overlapOf(closing(span, frame), usedSpans(job.run).spans)) return
  last?.abort.abort()
  const abort = new AbortController()
  const { signal } = abort
  const publish = (status: Proof['status']) => {
    if (!signal.aborted) updateOptimize(key, { proof: { at, span, abort, status } })
  }
  publish({ kind: 'loading', bars: 0 })
  try {
    const bars = await barsOf(job, span, signal, (count) => publish({ kind: 'loading', bars: count }))
    const times = bars.map((bar) => bar.time)
    const capital = job.run.initialCapital
    const segment = (result: BacktestResult, on: readonly Bar[]): Segment => {
      const opens = on.map((bar) => bar.time)
      const closes = on.map((bar) => bar.close)
      return { figures: figuresOf(result, opens, capital, closes), curve: curveOf(result.equity, opens, capital) }
    }
    if (job.pine) {
      const chosen = {
        ...job.pine.script,
        inputs: pineComboInputs(job.pine.script.schema, job.pine.script.inputs, job.combos[at]!),
      }
      const runOn = async (on: readonly Bar[]): Promise<BacktestResult> => {
        const reply = await rerunPineStrategy(chosen, on, job.pine!.market)
        if (reply.ok) return toBacktest(reply.strategy).result
        return fail(reply.error)
      }
      const [was, now] = await Promise.all([runOn(job.pine.bars), runOn(bars)])
      if (signal.aborted) return
      recordUsed(job.run, { checked: [{ ...spanOf(times, frame), combo: JSON.stringify(job.combos[at]) }] })
      publish({
        kind: 'done',
        before: segment(was, job.pine.bars),
        after: segment(now, bars),
        funding: 'same',
      })
      return
    }
    const { benchmark: _benchmark, funding, ashare, ...rest } = wholeRequest(job)
    const before: BacktestRequest = {
      ...rest,
      inputs: job.combos[at]!,
      ...(ashare ? { ashare } : {}),
      ...(funding ? { funding } : {}),
    }
    const limits = ashare ? ashareFor(times) : null
    const rates = funding
      ? await loadFunding(job.run.basis?.source ?? null, job.run.symbol, bars, signal).catch(() => null)
      : undefined
    const { ashare: _ashare, funding: _funding, ...plain } = before
    const after: BacktestRequest = {
      ...plain,
      bars,
      ...(limits ? { ashare: limits } : {}),
      ...(rates ? { funding: rates } : {}),
    }
    let [was, now] = await Promise.all([backtest(before, signal), backtest(after, signal)])
    const short = was.funding?.kind === 'missing' || now.funding?.kind === 'missing'
    const lost = rates === null
    if (short || lost) {
      const { funding: _was, ...first } = before
      const { funding: _now, ...second } = after
      ;[was, now] = await Promise.all([backtest(first, signal), backtest(second, signal)])
    }
    if (signal.aborted) return
    recordUsed(job.run, { checked: [{ ...spanOf(times, frame), combo: JSON.stringify(job.combos[at]) }] })
    publish({
      kind: 'done',
      before: segment(was, job.request!.bars),
      after: segment(now, bars),
      funding: lost ? 'failed' : short ? 'short' : 'same',
    })
  } catch (error) {
    publish({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}

async function barsOf(
  { run }: OptimizeJob,
  span: Span,
  signal: AbortSignal,
  onLoaded: (count: number) => void,
): Promise<readonly Bar[]> {
  const interval = frameOf(run)
  const source = run.basis?.source ? sourceById(run.basis.source) : null
  if (interval === null || !source) return fail(t`行情源没连上，取不到这一段。`)
  const { bars } = await loadSpanBars(
    {
      feed: source.feed(),
      source: source.id,
      symbol: run.symbol,
      interval,
      adjust: run.basis?.adjust ?? 'none',
      span,
    },
    signal,
    onLoaded,
  )
  return bars.length > 1 ? bars : fail(t`这段时间没有 K 线，换一段。`)
}
