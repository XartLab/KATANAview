// SPDX-License-Identifier: AGPL-3.0-only
import type {
  PineBreakpoint,
  PineInspectResult,
  PineResult,
  PineSeries,
  PineSymbol,
  SessionStatsRequest,
  SessionStatsResult,
} from '@katanaview/pine-wasm'
import type { PineSplitOptions, PineSplitStats } from './split-stats'

// 主线程与 Pine Worker（pine-worker.ts）之间的消息。引擎（wasm，GPL-3.0-only）在 @katanaview/pine-wasm，只在 Worker 里加载：
// 主线程这边只引类型，.wasm 用到 Pine 才取（#2151）。

export type ToPine =
  | ToPineSweepBars
  | ToPineSweep
  | ToPineOptimizeBars
  | ToPineOptimize
  | ToPineRun
  | ToPineInspect
  | ToPineSymbol
  | ToPineStats

/** 铺参数用的行情，一个 Worker 只收一次。 */
export type ToPineSweepBars = { type: 'sweepBars'; bars: Float64Array; intervalMs: number; tick: number }
/** 铺参数里的一组；只交回几个数，不交整份结果。 */
export type ToPineSweep = {
  type: 'sweep'
  id: number
  source: string
  inputs: Record<string, number | boolean | string>
}
/** 已平仓的净盈亏、笔数，和按平仓先后累计的最大回撤（≤ 0）。 */
export type SweepCell = { net: number; trades: number; drawdown: number }

/** 参数优化用的行情与切分口径，一个 Worker 只收一次。 */
export type ToPineOptimizeBars = {
  type: 'optimizeBars'
  bars: Float64Array
  intervalMs: number
  tick: number
  ticker: string
  series?: PineSeries[]
  inSampleSeries?: PineSeries[]
  stats: PineSplitOptions
}
/** 参数优化里的一组；Worker 内独立跑整段和样本内，只交回三段读数。 */
type ToPineOptimize = {
  type: 'optimize'
  id: number
  source: string
  inputs: Record<string, number | boolean | string>
}

export type ToPineRun = {
  type: 'run'
  id: number
  source: string
  /** 每根六个数：time、open、high、low、close、volume；随消息转移。 */
  bars: Float64Array
  intervalMs: number
  ticker: string
  tick: number
  inputs: Record<string, number | boolean | string>
  /** request.security 读的其他品种（analysis/pine/security.ts）。 */
  series?: PineSeries[]
  /** 做性能分析（编辑器用）。 */
  profile?: boolean
  /** 交回 `log.*()` 的消息，默认交。 */
  logs?: boolean
}

/** 停在某一根的某一行看变量（编辑器的调试）。 */
export type ToPineInspect = Omit<ToPineRun, 'type' | 'profile' | 'logs'> & {
  type: 'inspect'
  breakpoint: PineBreakpoint
}

/** 编辑器问光标处的名字（跳转定义、改名）；offset 是 UTF-16 偏移。 */
export type ToPineSymbol = { type: 'symbol'; id: number; source: string; offset: number; newName?: string }

/** 时段统计：bars 随消息转移。 */
export type ToPineStats = {
  type: 'stats'
  id: number
  request: Omit<SessionStatsRequest, 'bars'> & { bars: Float64Array }
}

export type FromPine =
  | { type: 'swept'; id: number; cell: SweepCell | null }
  | { type: 'optimized'; id: number; ms: number; stats: PineSplitStats }
  /** 引擎加载好、开始算：主线程从这一刻起计超时（取 .wasm 与编译不算在里面）。 */
  | { type: 'started'; id: number }
  | { type: 'result'; id: number; result: PineResult }
  | { type: 'inspect'; id: number; inspected: PineInspectResult }
  | { type: 'symbol'; id: number; symbol: PineSymbol }
  | { type: 'stats'; id: number; stats: SessionStatsResult }
  | { type: 'error'; id: number; error: string }
