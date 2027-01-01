// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

/** 图表处于断线保留态：记录断线原因与首次断线时刻，供图表变暗、状态牌写「停在 HH:MM」与快捷买卖禁单共用（#3881）。 */
export type ChartFeedDisconnect = {
  reason: 'service' | 'feed'
  stoppedAt: number
}

const states = new Map<string, ChartFeedDisconnect>()
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

export function noteChartFeedState(id: string, reason: 'service' | 'feed' | null, at: number): void {
  if (reason === null) {
    if (states.delete(id)) emit()
    return
  }
  const previous = states.get(id)
  if (previous) {
    if (previous.reason === reason) return
    states.set(id, { reason, stoppedAt: previous.stoppedAt })
    emit()
    return
  }
  states.set(id, { reason, stoppedAt: at })
  emit()
}

const chartFeedStateOf = (id: string): ChartFeedDisconnect | null => states.get(id) ?? null

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useChartFeedState = (id: string): ChartFeedDisconnect | null =>
  useSyncExternalStore(
    subscribe,
    () => chartFeedStateOf(id),
    () => chartFeedStateOf(id),
  )
