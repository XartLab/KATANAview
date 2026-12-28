// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

import type { StrategyRunDraft } from './host'

// 研究结果只交给目标工作区核对，不写进布局、浏览器存储或引擎。
const listeners = new Set<() => void>()
let pending: { workspaceId: string; draft: StrategyRunDraft } | null = null

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function setStrategyRunDraft(workspaceId: string, draft: StrategyRunDraft) {
  pending = { workspaceId, draft }
  for (const listener of listeners) listener()
}

export function clearStrategyRunDraft(workspaceId: string) {
  if (pending?.workspaceId !== workspaceId) return
  pending = null
  for (const listener of listeners) listener()
}

export function useStrategyRunDraft(workspaceId: string) {
  return useSyncExternalStore(
    subscribe,
    () => (pending?.workspaceId === workspaceId ? pending.draft : null),
    () => null,
  )
}
