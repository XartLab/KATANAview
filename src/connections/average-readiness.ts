// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 分时均价类告警（#2719、#2725 评审）每个品种的当日均价能不能判：判定那一侧（workspace/alert-monitor.ts）写，
// 建告警窗与告警面板读，用来写「为什么现在不判」。只在页面里、只记正在判定的品种，不存档。
// loading：正在用数据源的逐笔历史补今天开盘以来的成交；partial：补不全（数据源没有逐笔历史、拉满被截断、拉失败），
// 今天不判，盯着跨过日界以后从新的一天起判；no-trades：数据源没有逐笔，算不了均价；ready：可以判。
export type AverageReadiness = 'loading' | 'partial' | 'no-trades' | 'ready'

const states = new Map<string, AverageReadiness>()
const listeners = new Set<() => void>()
let version = 0

const notify = () => {
  version += 1
  for (const listener of listeners) listener()
}

export const averageReadiness = {
  get: (symbol: string): AverageReadiness | null => states.get(symbol) ?? null,
  set(symbol: string, state: AverageReadiness | null) {
    if ((states.get(symbol) ?? null) === state) return
    if (state === null) states.delete(symbol)
    else states.set(symbol, state)
    notify()
  },
  subscribe(listener: () => void) {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },
}

const snapshot = () => version

/** 读一个品种的状态，变了就重渲染；没在判定的品种是 null。 */
export function useAverageReadiness(symbol: string | null): AverageReadiness | null {
  useSyncExternalStore(averageReadiness.subscribe, snapshot, snapshot)
  return symbol ? averageReadiness.get(symbol) : null
}
