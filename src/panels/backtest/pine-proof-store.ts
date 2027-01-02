// SPDX-License-Identifier: AGPL-3.0-only
// Pine 策略的「换一段再验」：固定当前参数与脚本成本，在未参与挑参数的另一段历史上用 Pine Worker 原样再跑一次并排对比（#3990）。
import type { Bar } from '@katanaview/chart'
import { t } from '@lingui/core/macro'
import { useSyncExternalStore } from 'react'
import { toBacktest } from '../../analysis/pine/strategy'
import { rerunPine } from '../../analysis/pine/study'
import { sourceById } from '../../connections/sources/sources'
import { loadSpanBars } from '../kit/order/backtest-bars'
import type { StrategyRun } from '../kit/order/strategy-runs'
import {
  closing,
  curveOf,
  figuresOf,
  frameOf,
  freshSpans,
  overlapOf,
  spanOf,
  type Segment,
  type Span,
  type UsedSpans,
} from './proof-model'

export type PineProofStatus =
  | { kind: 'loading'; bars: number }
  | { kind: 'error'; message: string }
  | { kind: 'done'; before: Segment; after: Segment }

export type PineProof = {
  signature: string
  span: Span
  abort: AbortController
  status: PineProofStatus
}

export type PineProofDeps = {
  loadBars: (
    run: StrategyRun,
    span: Span,
    signal: AbortSignal,
    onLoaded: (count: number) => void,
  ) => Promise<readonly Bar[]>
  runScript: typeof rerunPine
}

const entries = new Map<string, PineProof>()
const history = new Map<string, UsedSpans>()
const listeners = new Set<() => void>()
const EMPTY_USED: UsedSpans = { spans: [], checked: [] }

const emit = () => {
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

/** 唯一标识一份 Pine 回测（图层、历史区间、脚本与参数）；参数或区间变了就不再沿用旧的样本外结果。 */
export function pineProofSignature(run: StrategyRun): string {
  const script = run.pineScript
  if (!script) return `${run.key}:none`
  return JSON.stringify([
    run.key,
    run.times[0] ?? 0,
    run.times.at(-1) ?? 0,
    script.source,
    script.inputs,
    script.tick,
    script.intervalMs,
  ])
}

/** 是否具备对当前 Pine 回测做样本外再验的条件。 */
export function canPineProof(run: StrategyRun): boolean {
  return (
    run.origin === 'pine' &&
    run.status.kind === 'done' &&
    run.pineScript !== undefined &&
    run.times.length > 1 &&
    frameOf(run) !== null &&
    Boolean(run.basis?.source)
  )
}

const usedKeyOf = (run: StrategyRun): string => `${run.symbol}:${frameOf(run) ?? ''}:${run.basis?.adjust ?? 'none'}`

/** 计算挑参数已用过的区间与紧邻的不重叠备选区间（前面一段 / 后面一段）。 */
export function pineProofPlan(run: StrategyRun, latest: number) {
  const frame = frameOf(run)
  if (frame === null || run.times.length < 2) return null
  const base: Span = { from: run.times[0]!, to: run.times.at(-1)! }
  const current = spanOf(run.times, frame)
  const stored = history.get(usedKeyOf(run)) ?? EMPTY_USED
  const spans = stored.spans.some((item) => item.from === current.from && item.to === current.to)
    ? stored.spans
    : [...stored.spans, current]
  const used: UsedSpans = { spans, checked: stored.checked }
  return { frame, base, used, ...freshSpans(base, used.spans, frame, latest) }
}

export function usePineProof(run: StrategyRun): PineProof | null {
  const sig = pineProofSignature(run)
  return useSyncExternalStore(subscribe, () => {
    const entry = entries.get(run.key)
    return entry && entry.signature === sig ? entry : null
  })
}

export function usePineUsed(run: StrategyRun): UsedSpans {
  const key = usedKeyOf(run)
  return useSyncExternalStore(subscribe, () => history.get(key) ?? EMPTY_USED)
}

export function clearPineProof(runKey: string): void {
  const existing = entries.get(runKey)
  if (!existing) return
  existing.abort.abort()
  entries.delete(runKey)
  emit()
}

export function resetPineProofForTests(): void {
  for (const entry of entries.values()) entry.abort.abort()
  entries.clear()
  history.clear()
  emit()
}

const defaultLoadBars: PineProofDeps['loadBars'] = async (run, span, signal, onLoaded) => {
  const interval = frameOf(run)
  const source = run.basis?.source ? sourceById(run.basis.source) : null
  if (interval === null || !source) throw new Error(t`行情源没连上，取不到这一段。`)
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
  return bars
}

const DEFAULT_DEPS: PineProofDeps = { loadBars: defaultLoadBars, runScript: rerunPine }

function recordPineChecked(run: StrategyRun, checkedSpan: Span): void {
  const frame = frameOf(run)
  if (frame === null || run.times.length < 2) return
  const key = usedKeyOf(run)
  const prev = history.get(key) ?? EMPTY_USED
  const base = spanOf(run.times, frame)
  const spans = prev.spans.some((item) => item.from === base.from && item.to === base.to)
    ? prev.spans
    : [...prev.spans, base]
  const combo = JSON.stringify(run.pineScript?.inputs ?? {})
  history.set(key, { spans, checked: [...prev.checked, { ...checkedSpan, combo }] })
}

/** 固定当前 Pine 脚本与参数，在不重叠的 span 上拉取 K 线并跑一遍样本外回测。 */
export async function verifyPine(
  run: StrategyRun,
  span: Span,
  deps: PineProofDeps = DEFAULT_DEPS,
  fallbackSpan: Span | null = null,
): Promise<void> {
  if (!canPineProof(run) || run.status.kind !== 'done' || !run.pineScript) return
  const frame = frameOf(run)
  if (frame === null) return
  const current = spanOf(run.times, frame)
  const stored = history.get(usedKeyOf(run)) ?? EMPTY_USED
  const usedSpans = stored.spans.some((item) => item.from === current.from && item.to === current.to)
    ? stored.spans
    : [...stored.spans, current]
  if (overlapOf(closing(span, frame), usedSpans)) return

  const signature = pineProofSignature(run)
  entries.get(run.key)?.abort.abort()
  const abort = new AbortController()
  const { signal } = abort
  let activeSpan = span
  const publish = (status: PineProofStatus) => {
    if (signal.aborted) return
    entries.set(run.key, { signature, span: activeSpan, abort, status })
    emit()
  }
  publish({ kind: 'loading', bars: 0 })

  try {
    let bars = await deps.loadBars(run, activeSpan, signal, (count) => publish({ kind: 'loading', bars: count }))
    if (signal.aborted) return
    if (bars.length < 2 && fallbackSpan && !overlapOf(closing(fallbackSpan, frame), usedSpans)) {
      activeSpan = fallbackSpan
      publish({ kind: 'loading', bars: 0 })
      bars = await deps.loadBars(run, activeSpan, signal, (count) => publish({ kind: 'loading', bars: count }))
      if (signal.aborted) return
    }
    if (bars.length < 2) throw new Error(t`这段时间没有 K 线，换一段。`)
    const strategy = await deps.runScript(run.pineScript, bars)
    if (signal.aborted) return
    if (!strategy) throw new Error(t`脚本没有交回回测结果`)

    const { result: afterResult } = toBacktest(strategy)
    const beforeCloses = run.prices?.closes ?? run.pineMarket?.bars.map((bar) => bar.close) ?? []
    const before: Segment = {
      figures: figuresOf(run.status.result, run.times, run.initialCapital, beforeCloses),
      curve: curveOf(run.status.result.equity, run.times, run.initialCapital),
    }
    const afterTimes = bars.map((bar) => bar.time)
    const afterCloses = bars.map((bar) => bar.close)
    const afterCapital = strategy.initial_capital || run.initialCapital
    const after: Segment = {
      figures: figuresOf(afterResult, afterTimes, afterCapital, afterCloses),
      curve: curveOf(afterResult.equity, afterTimes, afterCapital),
    }
    recordPineChecked(run, spanOf(afterTimes, frame))
    publish({ kind: 'done', before, after })
  } catch (error) {
    publish({ kind: 'error', message: error instanceof Error ? error.message : String(error) })
  }
}
