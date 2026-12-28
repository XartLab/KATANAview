// SPDX-License-Identifier: AGPL-3.0-only
import { useMemo, useSyncExternalStore } from 'react'
import type { BacktestTrade } from '../../../connections/sources/research'
import { useStrategyRuns, type StrategyRun } from './strategy-runs'

export type TradeFocus = {
  workspaceId: string
  chartId: string
  runKey: string
  configKey?: string
  symbol: string
  trade: BacktestTrade
  replay: boolean
}

// 只保存本窗口的选择。每次点同一行也发一次，让已被拖走的图表重新定位。
let selections = new Map<string, TradeFocus & { report: StrategyRun }>()
const listeners = new Set<() => void>()
const keyOf = (workspaceId: string, chartId: string) => JSON.stringify([workspaceId, chartId])

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function focusChartTrade(workspaceId: string, run: StrategyRun, trade: BacktestTrade, replay = false) {
  const { chartId, key: runKey, symbol } = run
  selections = new Map(selections).set(keyOf(workspaceId, chartId), {
    workspaceId,
    chartId,
    runKey,
    configKey: run.configKey,
    symbol,
    trade,
    replay,
    report: run,
  })
  for (const listener of listeners) listener()
}

export function clearTradeFocus(workspaceId: string, chartId: string) {
  const key = keyOf(workspaceId, chartId)
  if (!selections.has(key)) return
  selections = new Map(selections)
  selections.delete(key)
  for (const listener of listeners) listener()
}

// 定位到开头时图表会补更早的历史，重算的第 N 笔可能已换成另一笔。
// 保留点选时整份报告，取消选择后立即恢复最新计算。正在重算、参数修改、移除图层或品种变化仍会让选择失效。
export function useReviewedRuns(workspaceId: string) {
  const runs = useStrategyRuns()
  const current = useSyncExternalStore(
    subscribe,
    () => selections,
    () => selections,
  )
  return useMemo(
    () =>
      runs.map((run) => {
        const chosen = current.get(keyOf(workspaceId, run.chartId))
        return chosen &&
          chosen.runKey === run.key &&
          chosen.configKey === run.configKey &&
          chosen.symbol === run.symbol &&
          run.status.kind === 'done' &&
          !run.updating &&
          !chosen.report.updating &&
          chosen.report.title === run.title &&
          chosen.report.initialCapital === run.initialCapital
          ? chosen.report
          : run
      }),
    [current, runs, workspaceId],
  )
}

export function useTradeFocus(workspaceId: string, chartId: string) {
  const key = keyOf(workspaceId, chartId)
  return useSyncExternalStore(
    subscribe,
    () => selections.get(key) ?? null,
    () => null,
  )
}
