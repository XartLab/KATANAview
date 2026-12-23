// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar } from '@katanaview/chart'
import type { MessageDescriptor } from '@lingui/core'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useSyncExternalStore } from 'react'
import type { BacktestResult } from '../../../connections/sources/research'

// 图上策略脚本的回测结果（M3，#1993）：图表把每个策略图层的结果登在这里，「回测」面板（策略报告）读它。
// 面板之间不互相引入（.dependency-cruiser.cjs），所以经 kit 这一层；是同一个窗口里的运行状态，不存档（结果随时可由图上同一段 K 线重算）。

export type StrategyRunStatus =
  /** 在服务里跑着。 */
  | { kind: 'running' }
  | { kind: 'done'; result: BacktestResult }
  /** 脚本编译不过或超时（message 是原因），或请求失败。 */
  | { kind: 'error'; message: string }
  /** 没连上本机服务：策略在服务里跑，空态。 */
  | { kind: 'absent' }

/**
 * A 股约束这一次有没有用上（#2170）：applied 是用上了（规则的数值与来源写在报告里）；off 写原因：
 * not-ashare 品种不是 A 股（没有交易所规则）、user 用户在回测面板里关了、engine 这个引擎（Pine，外部 WASM）不支持。
 */
export type RunConstraints =
  | {
      kind: 'applied'
      settlement: 'T+0' | 'T+1'
      /** 最后一根适用的涨跌幅。 */
      priceLimitPercent: number | null
      /** 涨跌幅随日期变化的分段（按规则表的日期分层，如 ST 主板 2026-07-06 起由 5% 改 10%）；一段都没有是整段同一个幅度。 */
      limitSchedule: { from: number; percent: number | null }[]
      lot: { min: number; step: number }
      /** 图上的价格是复权价：涨跌停价按复权价算，会偏（报告里写明）。 */
      adjusted: boolean
    }
  | { kind: 'off'; reason: 'not-ashare' | 'user' | 'engine' }

/** 回测面板里改的、图上重跑要用的选项（面板之间不互相引入，经这一层）。 */
export type StrategyOptions = { ashare: boolean }

export type StrategyRun = {
  /** `${图表面板 id}:${图层 id}`。 */
  key: string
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
  /** 信号号的名字（脚本 strategy.signals、Pine 的 strategy.entry id）：用户脚本里是作者起的，原样显示。 */
  signals: readonly string[]
  /**
   * 内置示例策略（脚本没改过）的信号译名，次序同 signals（#3028 评审）：示例里的 signals 是我们起的固定英文标识，
   * 报告里按界面语言写；用户脚本、Pine 策略没有，写 signals 原文。
   */
  signalMessages?: readonly MessageDescriptor[]
  /** 跑的那段 K 线每根的开盘时刻（权益曲线的横轴）。 */
  times: readonly number[]
  /** 买入持有的基准要的价格：第一根的开盘、每根的收盘。 */
  prices?: { firstOpen: number; closes: readonly number[] }
  /**
   * 跑的那段 K 线本身（开高低收量，与 times 等长）：回测面板点一笔交易弹出的 K 线画它（#2852），周期与复权口径跟回测是同一份。
   * 是图上那一刻的拷贝：图上的实时那根原地改，不能直接拿引用。
   */
  bars?: readonly Bar[]
  /** 最小变动价位：交易 K 线弹层判「涨停日买入 / 跌停日卖出」时涨跌停价按它取整（同服务撮合的口径）；不知道是 undefined。 */
  tickSize?: number
  constraints?: RunConstraints
  /** 日线基准（沪深 300）的品种；没有是这个品种没有对应的基准。 */
  benchmarkSymbol?: string
  /** 图表周期的粗细：intraday 日内，daily 日线，coarse 周线及更粗（没有日频收益，日频年化、夏普、索提诺不算）。没给按日线看。 */
  cadence?: 'intraday' | 'daily' | 'coarse'
  status: StrategyRunStatus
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

let options: StrategyOptions = { ashare: true }
const optionListeners = new Set<() => void>()

/** 回测面板把选项登在这里，图上的策略跟着重跑（只在值变了才通知）。 */
export function setStrategyOptions(next: StrategyOptions) {
  if (next.ashare === options.ashare) return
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
  return [...map.values()]
}
