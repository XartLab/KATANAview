// SPDX-License-Identifier: AGPL-3.0-only
import { reportStats } from '@katanaview/market/backtest-stats'
import type { LaunchBacktest } from '@katanaview/market/wire/engine-launch'
import { chartFrame } from '../kit/chart-interval'
import { reportRef } from '../kit/order/current-report'
import type { StrategyRun } from '../kit/order/strategy-runs'
import type { Settings } from '../kit/types'
import { pineCurrentInputs } from './optimize-model'
import { jobBars, jobSource, runSource, type OptimizeEntry } from './optimize-store'

/** 从回测启动时带走的凭据。run 要是能启动的那份（checkLaunch 过了）；缺了哪样拼不全就是 null。 */
export function launchBacktest(
  run: StrategyRun,
  settings: Settings,
  { job, tried }: Pick<OptimizeEntry, 'job' | 'tried'>,
): LaunchBacktest | null {
  const { status, times, costs, request, basis, initialCapital } = run
  const timeframe = chartFrame(settings)
  const report = reportRef(run)
  const [from, to] = [times[0], times.at(-1)]
  if (status.kind !== 'done' || !costs || !report || timeframe === null || from === undefined || to === undefined)
    return null
  const { trades, equity, funding } = status.result
  const stats = reportStats(trades, equity, initialCapital)
  const profit = stats.finalEquity - initialCapital
  const currentInputs =
    request?.inputs ?? (run.pineScript ? pineCurrentInputs(run.pineScript.schema, run.pineScript.inputs) : null)
  const sourceKey = runSource(run)
  // 图上这组参数是不是这次优化里跑完的：换了脚本或品种的结果跟它无关，附带着跑的原参数（total 之后那组）也不算。
  const tuned =
    job &&
    currentInputs &&
    sourceKey !== undefined &&
    job.run.symbol === run.symbol &&
    jobSource(job) === sourceKey &&
    job.rows.some(
      (row) =>
        !('error' in row) &&
        row.index < job.total &&
        job.combos[row.index]?.every((value, index) => value === currentInputs[index]),
    )
  const bars = job ? jobBars(job) : []
  return {
    timeframe,
    from,
    to,
    bars: times.length,
    source: basis?.source ?? null,
    costs: { ...costs, fundingShort: funding?.kind === 'missing' },
    capital: initialCapital,
    result: {
      profit,
      profitRate: profit / initialCapital,
      drawdown: Math.abs(stats.maxDrawdown),
      drawdownRate: Math.abs(stats.maxDrawdownPct),
      // 没平的不算，跟报告、优化表里的笔数同一个数法。
      trades: stats.count,
    },
    tuning:
      tuned && bars[job.split]
        ? { tried: tried.count, from: bars[0]!.time, split: bars[job.split]!.time, to: bars.at(-1)!.time }
        : null,
    report,
  }
}
