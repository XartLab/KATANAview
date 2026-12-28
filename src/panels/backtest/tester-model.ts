// SPDX-License-Identifier: AGPL-3.0-only
import { reportStats } from '@katanaview/market/backtest-stats'
import { correlation } from '../../analysis/calc'
import type { BacktestResult, BacktestTrade } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'
import { analyze } from './analysis-model'

// OpenMarket Reading the Strategy Tester「Trades」（#637，2026-12-27）。
const LIMIT = 10_000

export function tradeBook(trades: readonly BacktestTrade[]) {
  const closed = trades.filter((t) => !t.open).sort((a, b) => (a.exitTime ?? Infinity) - (b.exitTime ?? Infinity))
  let cumulative = 0
  const first = Math.max(0, closed.length - LIMIT)
  const rows = []
  for (const [i, trade] of closed.entries()) {
    cumulative += trade.pnl
    if (i >= first) rows.push({ trade, number: i + 1, cumulative })
  }
  const open = trades.filter((t) => t.open).map((trade, i) => ({ trade, number: i + 1, cumulative: null }))
  return { rows, open, total: closed.length }
}

export function distribution(trades: readonly BacktestTrade[]) {
  const { rows, total } = tradeBook(trades)
  const kept = rows.map((row) => row.trade)
  const stats = reportStats(kept, [], 0)
  let wins = 0,
    losses = 0,
    best = 0,
    worst = 0
  const bins = Array<number>(12).fill(0)
  const span = stats.largestWin - stats.largestLoss
  for (const { pnl } of kept) {
    wins = pnl > 0 ? wins + 1 : 0
    losses = pnl < 0 ? losses + 1 : 0
    best = Math.max(best, wins)
    worst = Math.max(worst, losses)
    const index = span ? Math.min(11, Math.floor((12 * (pnl - stats.largestLoss)) / span)) : 6
    bins[index] = bins[index]! + 1
  }
  return { bins, best, worst, stats, total, span }
}

// 按收盘后仍持仓的柱计，同一根上重叠的分批持仓只算一次。
export function exposure(result: Pick<BacktestResult, 'trades' | 'equity'>) {
  const n = result.equity.length
  if (!n) return null
  const edges = new Int32Array(n + 1)
  for (const t of result.trades) {
    if (!t.open && t.exitBar === null) return null
    const end = t.exitBar ?? n
    edges[t.entryBar] = edges[t.entryBar]! + 1
    edges[end] = edges[end]! - 1
  }
  let count = 0,
    held = 0
  for (let i = 0; i < n; i++) {
    count += edges[i]!
    if (count > 0) held++
  }
  return held / n
}

// 必须成对舍弃无效区间，否则一方亏光后，两列有效收益会错开日期。
function pairedCorrelation(a: readonly number[], b: readonly number[]) {
  const x: number[] = [],
    y: number[] = []
  for (let i = 1; i < a.length; i++) {
    if (a[i - 1]! <= 0 || b[i - 1]! <= 0) continue
    x.push(a[i]! / a[i - 1]! - 1)
    y.push(b[i]! / b[i - 1]! - 1)
  }
  return correlation(x, y)
}

export function compareStrategies(runs: readonly StrategyRun[], riskFree: number) {
  const columns = runs.flatMap((run) => {
    if (run.status.kind !== 'done' || run.updating || run.initialCapital <= 0) return []
    const { result } = run.status
    if (!result.equity.length || result.equity.length !== run.times.length) return []
    const stats = reportStats(result.trades, result.equity, run.initialCapital)
    const { strategy } = analyze(run, result, riskFree)
    const points = result.equity.map((v, i) => ({ time: run.times[i]!, value: v / run.initialCapital - 1 }))
    return [{ run, result, stats, sharpe: strategy.sharpe, points }]
  })
  const first = columns[0]
  if (
    !first ||
    columns.length !== runs.length ||
    columns.some(
      (c) => c.points.length !== first.points.length || c.points.some((p, i) => p.time !== first.points[i]!.time),
    )
  )
    return null
  const pairs = columns.flatMap((a, i) =>
    columns.slice(i + 1).map((b) => ({ a, b, value: pairedCorrelation(a.result.equity, b.result.equity) })),
  )
  // 每份分到相同本金，沿用同一套报告指标。合并净利按总本金的百分比展示。
  const equity = first.points.map((_, i) => columns.reduce((sum, c) => sum + c.points[i]!.value + 1, 0))
  const trades = columns.flatMap(({ run, result }) =>
    result.trades.map((t) => ({
      ...t,
      pnl: t.pnl / run.initialCapital,
      commission: t.commission / run.initialCapital,
    })),
  )
  const stats = reportStats(trades, equity, columns.length)
  const { strategy } = analyze({ ...first.run, initialCapital: columns.length }, { equity, trades }, riskFree)
  return { columns, pairs, combined: { stats, sharpe: strategy.sharpe } }
}
