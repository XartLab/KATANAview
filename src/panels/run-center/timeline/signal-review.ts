// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { EngineAiAnswer } from '@katanaview/market/wire/engine'
import type { HistoryInstance } from '@katanaview/market/wire/engine-history'
import { correlation, mean } from '../../../analysis/calc'

const minute = 60_000
export type Signal = { at: number; bar: number; score: number; ordered: boolean | null }

// 只用决策时的有符号权重或明确的多空回答。拒单、没下单也要看，不能只挑成交过的信号。
export function signalsIn(
  from: number,
  to: number,
  records: HistoryInstance['decisions'],
  answers: readonly EngineAiAnswer[],
  archive: readonly Signal[] = [],
) {
  const predictions: Signal[] = archive.map(({ at, bar, score, ordered }) => ({ at, bar, score, ordered }))
  for (const { at, decision: d } of records) {
    if (d.weight == null || !['ordered', 'refused', 'on_target', 'below_min', 'signal_flat'].includes(d.reason))
      continue
    predictions.push({ at, bar: d.bar_ts, score: d.weight, ordered: d.reason === 'ordered' })
  }
  for (const a of answers)
    if (a.action === 'buy' || a.action === 'sell')
      predictions.push({ at: a.time, bar: a.barTs, score: a.action === 'buy' ? 1 : -1, ordered: a.ordered })
  // 同一根策略 K 线只保留最先记录的信号，不用后来的修订替换它。
  const seen = new Set<number>()
  return predictions
    .sort((a, b) => a.at - b.at)
    .filter((p) => {
      if (
        !Number.isSafeInteger(p.at) ||
        !Number.isSafeInteger(p.bar) ||
        p.bar <= 0 ||
        p.bar > p.at ||
        !Number.isFinite(p.score) ||
        !p.score ||
        seen.has(p.bar)
      )
        return false
      seen.add(p.bar)
      return p.at >= from && p.at <= to
    })
}

const nextOpen = (at: number) => Math.floor(at / minute) * minute + minute
export function signalSpan(signals: Signal[], to: number, minutes: number) {
  if (!signals.length) return null
  const from = nextOpen(signals[0].at)
  const last = Math.min(
    nextOpen(signals.at(-1)!.at) + (minutes - 1) * minute,
    Math.floor(to / minute) * minute - minute,
  )
  return from <= last ? { from, to: last } : null
}

type Price = Pick<Bar, 'time' | 'open' | 'close'>
export function evaluateSignals(signals: Signal[], bars: readonly Price[], to: number, minutes: number) {
  const prices = new Map<number, Price | null>()
  for (const bar of bars) prices.set(bar.time, prices.has(bar.time) ? null : bar)
  const cut = Math.floor(signals.length * 0.75)
  const rows = signals.map((s, i) => {
    const start = nextOpen(s.at),
      end = start + minutes * minute
    const record = { ...s, start, end, holdout: i >= cut }
    if (end > to) return { ...record, outcome: null, missing: 'pending' as const }
    // 午休、停牌和断档都不能通过跳到下一根有数据的 K 线来跨过。
    for (let time = start; time < end; time += minute) {
      const bar = prices.get(time)
      if (!bar || !Number.isFinite(bar.open) || !Number.isFinite(bar.close) || bar.open <= 0 || bar.close <= 0)
        return { ...record, outcome: null, missing: 'gap' as const }
    }
    const entry = prices.get(start)!.open,
      exit = prices.get(end - minute)!.close
    const change = exit / entry - 1
    return { ...record, missing: null, outcome: { entry, exit, change, directed: Math.sign(s.score) * change } }
  })
  const sample = rows.flatMap((r) => (r.holdout && r.outcome ? [{ score: r.score, ...r.outcome }] : []))
  return {
    rows,
    held: rows.length - cut,
    count: sample.length,
    hits: sample.filter((r) => r.directed > 0).length,
    average: mean(sample.map((r) => r.directed)),
    ic:
      sample.length >= 3
        ? correlation(
            sample.map((r) => r.score),
            sample.map((r) => r.change),
          )
        : null,
  }
}

// 前段的持有窗口不能越过留出区间。按单次信号统计，重叠持有窗口不复利相加。
export function signalWindows(rows: ReturnType<typeof evaluateSignals>['rows'], costBp: number) {
  const boundary = rows.find((r) => r.holdout)?.start ?? Infinity
  const fee = Number.isFinite(costBp) && costBp >= 0 ? costBp / 10000 : null
  return [false, true].map((holdout) => {
    const all = rows.filter((r) => r.holdout === holdout)
    const considered = all.filter((r) => holdout || r.end <= boundary)
    const scores = considered.flatMap((r) => (r.outcome ? [r.outcome.directed] : []))
    const gross = mean(scores)
    return {
      holdout,
      total: all.length,
      count: scores.length,
      overlap: all.length - considered.length,
      pending: considered.filter((r) => r.missing === 'pending').length,
      gap: considered.filter((r) => r.missing === 'gap').length,
      unordered: considered.filter((r) => r.outcome && r.ordered === false).length,
      gross,
      net: gross === null || fee === null ? null : gross - fee,
      hit: !scores.length || fee === null ? null : scores.filter((x) => x > fee + 1e-12).length / scores.length,
    }
  })
}
