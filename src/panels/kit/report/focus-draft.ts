// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useSyncExternalStore } from 'react'

// 「特别关注的方向」还没发出去的草稿（#2770）：照「问 Agent」那条短暂通道（kit/ask-agent.ts 的 drafts）放在模块内存里，
// 面板切页签、重新挂上都还在；刷新就没了，不进存档、不走 panelAction（是人还没发出的草稿，不是面板设置）。
// 键：个股是 stock:品种，看板的稿件格是 模块:交易日。

const drafts = new Map<string, string>()
const listeners = new Set<() => void>()

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function setFocusDraft(key: string, text: string): void {
  if (text === '') drafts.delete(key)
  else drafts.set(key, text)
  for (const listener of listeners) listener()
}

/** 读写一处的关注方向草稿：[现在的字, 改它]。 */
export function useFocusDraft(key: string): [string, (text: string) => void] {
  const text = useSyncExternalStore(
    subscribe,
    () => drafts.get(key) ?? '',
    () => '',
  )
  const set = useCallback((next: string) => setFocusDraft(key, next), [key])
  return [text, set]
}
