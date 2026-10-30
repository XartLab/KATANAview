// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 「重新定位」信号（#1462）：菜单再点一次「快速上手」、面板里点了指到当前这一节的链接，设置（doc、anchor）都没变，面板要靠这个信号再滚到目标。
// 一次性的视图状态：只在内存里，不存档、不进撤销历史（跟 ask-agent.ts 的短暂通道同一类）；按面板 id 记一个递增的数，面板看到数变了就重新定位。

const counts = new Map<string, number>()
const listeners = new Set<() => void>()

export function postReveal(widgetId: string): void {
  counts.set(widgetId, (counts.get(widgetId) ?? 0) + 1)
  for (const listener of listeners) listener()
}

export const revealCount = (widgetId: string): number => counts.get(widgetId) ?? 0

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useReveal = (widgetId: string): number =>
  useSyncExternalStore(
    subscribe,
    () => revealCount(widgetId),
    () => 0,
  )
