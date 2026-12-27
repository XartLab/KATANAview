// SPDX-License-Identifier: AGPL-3.0-only
import { isTradingDay } from '@katanaview/market/rules'
import type { BacktestResult } from '../../connections/sources/research'
import type { RunCalendar, StrategyRun } from '../kit/order/strategy-runs'
import {
  benchmarkCurve,
  buyAndHold,
  curveStats,
  dailyReturns,
  riskStats,
  sampleSize,
  type RiskStats,
  type SampleSize,
} from '@katanaview/market/backtest-stats'

// 策略报告里「策略 / 买入持有 / 沪深 300」三列的读数（#2170）：把市场包 backtest-stats 的纯函数按一次回测的结果接起来。口径在 backtest-stats.ts 头注释（R1–R7）。

export type CurveReading = RiskStats & { totalReturn: number | null }

export type BenchmarkReading =
  | { kind: 'none' }
  | { kind: 'error'; symbol: string; error: string; message?: string }
  | {
      kind: 'ok'
      symbol: string
      mode: 'same-day' | 'previous-close'
      /** 与权益曲线逐点对齐，起点之前是 null。 */
      curve: (number | null)[]
      reading: CurveReading
    }

export type Analysis = {
  /** 按 A 股交易日历数一年的期数（R3）。 */
  ashare: boolean
  /** 周期超过一天或数据太短（short）时不计算年化、夏普、索提诺。 */
  dailyMetrics: boolean
  /** 数据不到 2 天。 */
  short: boolean
  strategy: CurveReading
  buyHold: { curve: number[]; reading: CurveReading } | null
  benchmark: BenchmarkReading
  /** 策略区间收益减沪深 300 区间收益；任一边没有是 null。 */
  excess: number | null
  /** 样本：交易笔数、有持仓的天数、够不够（R8）。 */
  sample: SampleSize
}

const DAY = 86_400_000
/** 不到 2 天的数据不写年化、夏普、索提诺：两天一算年化就能到百分之几百。 */
const MIN_SPAN = 2 * DAY
const BEIJING = 8 * 3_600_000

/** R3：一年的期数，按品种的交易日历，不从 K 线猜：A 股数 end 那一年的交易日。 */
export function periodsPerYear(calendar: RunCalendar, end: number): number {
  if (calendar === 'cn') {
    const year = new Date(end + BEIJING).getUTCFullYear()
    let count = 0
    for (let at = Date.UTC(year, 0, 1); at < Date.UTC(year + 1, 0, 1); at += DAY)
      if (isTradingDay(new Date(at).toISOString().slice(0, 10), 'cn')) count++
    return count
  }
  return calendar === 'always' ? 365 : 252
}

export function analyze(
  run: Pick<StrategyRun, 'times' | 'initialCapital' | 'prices' | 'benchmarkSymbol' | 'calendar' | 'cadence'>,
  result: Pick<BacktestResult, 'equity' | 'benchmark'> & {
    trades?: Pick<BacktestResult['trades'][number], 'entryBar' | 'exitBar'>[]
  },
  riskFreePercent: number,
): Analysis {
  const ashare = run.benchmarkSymbol !== undefined
  const coarse = run.cadence === 'coarse'
  const short = !coarse && (run.times.at(-1) ?? 0) - (run.times[0] ?? 0) < MIN_SPAN
  const dailyMetrics = !coarse && !short
  const perYear = periodsPerYear(run.calendar, run.times.at(-1) ?? 0)
  const initial = run.initialCapital
  const equity = result.equity
  const final = equity.at(-1) ?? initial
  const strategy: CurveReading = dailyMetrics
    ? {
        ...riskStats(
          dailyReturns(run.times, equity, initial),
          initial > 0 ? final / initial : 0,
          perYear,
          riskFreePercent,
        ),
        totalReturn: initial > 0 ? final / initial - 1 : null,
      }
    : {
        periods: 0,
        perYear,
        annualReturn: null,
        sharpe: null,
        sortino: null,
        totalReturn: initial > 0 ? final / initial - 1 : null,
      }
  // 单列和等本金合并列都以本金为尺度，容忍归一化、累加和还原时的浮点尾差。
  const tolerance = 8 * Number.EPSILON * Math.abs(initial)
  if (
    dailyMetrics &&
    (result.trades?.length === 0 || equity.every((value) => Math.abs(value - initial) <= tolerance))
  ) {
    strategy.sharpe = null
    strategy.sortino = null
  }
  let buyHold: Analysis['buyHold'] = null
  if (run.prices && run.prices.closes.length === equity.length && run.prices.firstOpen > 0) {
    const curve = buyAndHold(run.prices.firstOpen, run.prices.closes, initial)
    buyHold = {
      curve,
      reading: curveStats(run.times, curve, initial, perYear, riskFreePercent, 'initial', dailyMetrics),
    }
  }
  let benchmark: BenchmarkReading = { kind: 'none' }
  const given = result.benchmark
  if (given && 'error' in given)
    benchmark = {
      kind: 'error',
      symbol: given.symbol,
      error: given.error,
      ...(given.message ? { message: given.message } : {}),
    }
  else if (given) {
    const curve = benchmarkCurve(given.closes, initial)
    benchmark = {
      kind: 'ok',
      symbol: given.symbol,
      mode: given.mode,
      curve,
      reading: curveStats(run.times, curve, initial, perYear, riskFreePercent, 'first', dailyMetrics),
    }
  }
  const excess =
    benchmark.kind === 'ok' && strategy.totalReturn !== null && benchmark.reading.totalReturn !== null
      ? strategy.totalReturn - benchmark.reading.totalReturn
      : null
  return {
    ashare,
    dailyMetrics,
    short,
    strategy,
    buyHold,
    benchmark,
    excess,
    sample: sampleSize(run.times, result.trades ?? []),
  }
}
