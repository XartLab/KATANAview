// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { useSyncExternalStore } from 'react'
import type { BacktestResult } from '../../connections/research'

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
  signals: readonly string[]
  /** 跑的那段 K 线每根的开盘时刻（权益曲线的横轴）。 */
  times: readonly number[]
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

export function useStrategyRuns(): readonly StrategyRun[] {
  const map = useSyncExternalStore(subscribe, snapshot, snapshot)
  return [...map.values()]
}
