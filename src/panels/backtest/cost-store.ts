// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { CostLevel } from '@katanaview/market/backtest-cost'
import { pineBreakEven } from '../../analysis/pine/break-even'
import { research, type BacktestBreakEven, type BacktestResult } from '../../connections/sources/research'
import type { StrategyRun } from '../kit/order/strategy-runs'

// 成本拨杆（#1105；#3987 支持 Pine）的窗口状态，按图上的策略图层各存一份。成本本身存在图表设置里（kit/order/backtest-setup.ts），
// 图表照它重跑；这里只有还没松手的滑块位置和找到的平衡点。

export type CostEntry = {
  /** 滑块拖到哪儿。只对着拖的时候那份结果有效：新结果一到就作废，照新的那份显示。 */
  draft: { of: BacktestResult; costs: CostLevel } | null
  /** 平衡点跟成本无关，只在行情、策略、本金或资金费变了才重找。 */
  breakEven: { id: string; value: BacktestBreakEven | 'failed' } | null
}

const EMPTY: CostEntry = { draft: null, breakEven: null }
let entries: ReadonlyMap<string, CostEntry> = new Map()
const listeners = new Set<() => void>()
export const costEntry = (key: string): CostEntry => entries.get(key) ?? EMPTY

export function updateCost(key: string, change: Partial<CostEntry>) {
  entries = new Map(entries).set(key, { ...costEntry(key), ...change })
  for (const listener of listeners) listener()
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export function useCostEntry(key: string): CostEntry {
  const read = () => costEntry(key)
  return useSyncExternalStore(subscribe, read, read)
}

/** 能拖成本看估算的：A 股的费率是交易所规则定的；Pine 只在按比例收费且脚本没写成变量时支持。 */
export const canCost = (run: StrategyRun) =>
  run.status.kind === 'done' &&
  (run.origin === 'pine'
    ? run.pineScript !== undefined &&
      run.pineMarket !== undefined &&
      run.costs?.fixed === undefined &&
      run.costs?.commission !== null &&
      run.costs?.slippage !== null
    : run.request !== undefined && !run.request.ashare)

/** 平衡点是给哪一份找的。 */
export const breakEvenId = ({ origin, symbol, settingsKey, initialCapital, request }: StrategyRun) =>
  origin === 'pine'
    ? JSON.stringify([symbol, settingsKey, initialCapital])
    : JSON.stringify([symbol, settingsKey, request?.funding?.length ?? null])

/** 找平衡点；signal 断了（换了品种、参数或行情段）就不写。 */
export async function searchBreakEven(run: StrategyRun, signal: AbortSignal): Promise<void> {
  const id = breakEvenId(run)
  if (run.origin === 'pine') {
    if (!run.pineScript || !run.pineMarket) return
    const value = await pineBreakEven.find(run.pineScript, run.pineMarket.bars, run.pineRun?.market, signal)
    if (!signal.aborted) updateCost(run.key, { breakEven: { id, value: value ?? 'failed' } })
    return
  }
  if (!run.request) return
  const { benchmark: _benchmark, ...request } = run.request
  const reply = await research.breakEven(request, signal)
  if (!signal.aborted) updateCost(run.key, { breakEven: { id, value: reply.ok ? reply.value : 'failed' } })
}
