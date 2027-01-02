// SPDX-License-Identifier: AGPL-3.0-only
import type { Span } from '../prospect/prospect-model'
import type { MessageDescriptor } from '@lingui/core'
import type { Bar } from '@katanaview/chart'
import type { PaperStrategy } from '@katanaview/market/wire/trading'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { tradesRoundTheClock, type Instrument } from '@katanaview/market/instruments'
import type { PineInput } from '@katanaview/pine-wasm'
import { useMemo, useSyncExternalStore } from 'react'
import type { backtestPine, PineScriptRun } from '../../../analysis/pine/study'
import { ASHARE_VENUES, type RunConstraints } from '../market/ashare-constraints'
import type { RunCosts } from './backtest-costs'
import type { BacktestSpan } from './backtest-setup'
import type { BacktestExits, BacktestRequest, BacktestResult } from '../../../connections/sources/research'

// 图上策略脚本的回测结果（M3，#1993）：图表把每个策略图层的结果登在这里，「回测」面板（策略报告）读它。
// 面板之间不互相引入（.dependency-cruiser.cjs），所以经 kit 这一层；是同一个窗口里的运行状态，不存档（区间和设置存着，重跑一遍结果一样）。

export type StrategyRunStatus =
  /** 在服务里跑着。 */
  | { kind: 'running' }
  | { kind: 'done'; result: BacktestResult }
  /** 脚本编译不过或超时（message 是原因），或请求失败。 */
  | { kind: 'error'; message: string }
  /** 没连上本机服务：策略在服务里跑，空态。 */
  | { kind: 'absent' }

/** 回测面板里改的、图上重跑要用的选项（面板之间不互相引入，经这一层）。exits 是离场规则（#3039）。成本存在图表设置里（backtest-setup.ts）。 */
export type StrategyOptions = { ashare: boolean; exits: BacktestExits }

export const NO_EXITS: BacktestExits = { stopLossPercent: null, takeProfitPercent: null, maxHoldDays: null }

const sameOptions = (a: StrategyOptions, b: StrategyOptions) =>
  a.ashare === b.ashare &&
  a.exits.stopLossPercent === b.exits.stopLossPercent &&
  a.exits.takeProfitPercent === b.exits.takeProfitPercent &&
  a.exits.maxHoldDays === b.exits.maxHoldDays

/**
 * 回测用的价格口径（#3039）：K 线按图上的复权方式取，adjust 是实际用的（数据源不支持、柱从逐笔建时是 none）；
 * source 是取 K 线的数据源编号，报告按它取最近一次因子的日期。
 */
export type PriceBasis = { adjust: 'none' | 'forward' | 'backward'; source: string | null }

/**
 * 这次回测跑的是哪一段：slot 是图表设置里那段区间的键，from、to 是存着的固定区间，实际头尾看 times。
 * capped 是区间太长、只留了后面 MAX_SPAN_BARS 根；chart 是柱从逐笔建、取不到历史，只用了图上已有的，重开图表会变。
 */
export type RunSpan = BacktestSpan & { slot: string; capped: boolean; chart: boolean }

export type StrategyRun = {
  /** `${图表面板 id}:${图层 id}`。 */
  key: string
  elapsedMs?: number
  /** 复盘定位允许图表补历史，但必须保持策略和计价设置一致。 */
  configKey?: string
  /** configKey 去掉成本。只换了成本时它不变，报告留着旧的等新的。 */
  settingsKey?: string
  /** 开跑时图层和成本的写法（current-report.ts 的 askedFor），拿它认报告是不是图上现在这份。 */
  asked?: string
  /** 这次按什么成本算的。 */
  costs?: RunCosts
  /** 换了成本或区间正在重算，status 里还是换之前的结果。 */
  updating?: boolean
  /** 谁跑的：本机服务里的脚本策略，或 Worker 里的 Pine 策略（两路各管各的清理）。 */
  origin: 'script' | 'pine'
  chartId: string
  layerId: string
  symbol: string
  /** 品种给人看的短名：A 股的简称；没有简称（加密）或目录没到时是显示代码（BTCUSDT.P），不显示内部 id。 */
  symbolName?: string
  /** 脚本声明里的标题（英文原名）；报告标题优先用 titleMessage。 */
  title: string
  /** 内置示例策略在指标库里的中文显示名（跟界面语言走，读时再翻）；用户改过的脚本没有，用 title。 */
  titleMessage?: MessageDescriptor
  initialCapital: number
  /** Pine 策略在 strategy(risk_free_rate=...) 声明的年化无风险利率（%）。 */
  riskFreeRate?: number
  signals: readonly string[]
  /** 跑的那段 K 线每根的开盘时刻（权益曲线的横轴）。 */
  times: readonly number[]
  /** 买入持有的基准要的价格：第一根的开盘、每根的收盘。 */
  prices?: { firstOpen: number; closes: readonly number[] }
  constraints?: RunConstraints
  /** 回测的价格口径（复权方式与最近一次因子日期）。 */
  basis?: PriceBasis
  span?: RunSpan
  /** 这次带进去的离场规则与滑点（跳数、最小价位），报告写明；Pine 路径没有。 */
  exits?: BacktestExits
  slippage?: { ticks: number; tick: string }
  /** 日线基准（沪深 300）的品种；没有是这个品种没有对应的基准。 */
  benchmarkSymbol?: string
  /** 按哪种交易日历年化。 */
  calendar: RunCalendar
  /** intraday 日内，daily 日线，coarse 超过一天（没有日频收益）。没给按日线看。 */
  cadence?: 'intraday' | 'daily' | 'coarse'
  /** 这次发给服务的请求。参数优化拿它换参数再跑，保证跟图上这份报告是同一段行情、同一套成交设置；Pine 路径没有。 */
  request?: BacktestRequest
  /** Pine 没有服务请求。试算与回测共用同一段行情，避免补历史后进出场下标错位。 */
  pineMarket?: { bars: readonly Bar[]; tickSize: number }
  /** 报告是拿这几样跑的：图层的参数、换进去的成本、别的品种从哪取。换一份源码照跑，数才能直接比。 */
  pineRun?: {
    params: Parameters<typeof backtestPine>[1]
    costs: Parameters<typeof backtestPine>[4]
    market: Parameters<typeof backtestPine>[5]
  }
  /** 脚本和参数，照这份在 pineMarket 上能原样再跑；schema 是脚本声明的参数表。 */
  pineScript?: PineScriptRun & { schema: readonly PineInput[] }
  /** 回测用的那段行情，启动前推未来要用。 */
  tested?: Span
  paperStrategy?: Omit<PaperStrategy, 'account' | 'quantity' | 'dailyLoss'>
  /** 图层改之前的脚本和参数，在同一段行情、同一套成本上重跑的结果；没改过没有，正在跑时也没有。 */
  before?: { initialCapital: number; status: Extract<StrategyRunStatus, { kind: 'done' | 'error' }> }
  status: StrategyRunStatus
}

/** always 全天候，cn 按 A 股开市的日子，weekdays 只知道周末休市。 */
export type RunCalendar = 'always' | 'cn' | 'weekdays'
export const calendarOf = (instrument: Pick<Instrument, 'category' | 'venue'> | null): RunCalendar => {
  if (instrument && tradesRoundTheClock(instrument)) return 'always'
  return instrument && ASHARE_VENUES.includes(instrument.venue) ? 'cn' : 'weekdays'
}

let runs: ReadonlyMap<string, StrategyRun> = new Map()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

/** 给人看的品种短名：有简称用简称，没有用显示代码；绝不显示内部 id（「300750.XSHE」）。 */
export const symbolLabel = (symbol: string, name: string | undefined): string =>
  name?.trim() || parseSymbolRef(symbol).code

export function publishStrategyRun(run: StrategyRun) {
  const next = new Map(runs)
  next.set(run.key, run)
  runs = next
  emit()
}

/** 开始跑：只换了成本的留着上一份结果，标成在更新；别的显示正在回测。 */
export function startStrategyRun(run: Omit<StrategyRun, 'status'>) {
  const before = runs.get(run.key)
  publishStrategyRun(
    before?.status.kind === 'done' && before.settingsKey !== undefined && before.settingsKey === run.settingsKey
      ? { ...before, updating: true }
      : { ...run, status: { kind: 'running' } },
  )
}

/** 现在登着的那份；没有是 undefined。 */
export const strategyRun = (key: string): StrategyRun | undefined => runs.get(key)

/** 这张图上不在 keep 里的策略结果都摘掉（图层删了、隐藏了、图关了）。 */
export function pruneStrategyRuns(chartId: string, origin: StrategyRun['origin'], keep: ReadonlySet<string>) {
  const stale = [...runs.values()].filter(
    (run) => run.chartId === chartId && run.origin === origin && !keep.has(run.key),
  )
  if (stale.length === 0) return
  const next = new Map(runs)
  for (const run of stale) next.delete(run.key)
  runs = next
  emit()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
const snapshot = () => runs

let options: StrategyOptions = { ashare: true, exits: NO_EXITS }
const optionListeners = new Set<() => void>()

/** 回测面板把选项登在这里，图上的策略跟着重跑（只在值变了才通知）。 */
export function setStrategyOptions(next: StrategyOptions) {
  if (sameOptions(next, options)) return
  options = next
  for (const listener of optionListeners) listener()
}

export function useStrategyOptions(): StrategyOptions {
  return useSyncExternalStore(
    (listener) => {
      optionListeners.add(listener)
      return () => optionListeners.delete(listener)
    },
    () => options,
    () => options,
  )
}

export function useStrategyRuns(): readonly StrategyRun[] {
  const map = useSyncExternalStore(subscribe, snapshot, snapshot)
  return useMemo(() => [...map.values()], [map])
}
