// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 面板说「我这一格现在很小，标题栏的工具全收进『»』」（2026-12-02 用户定：格子太小时只要看到行情就够，工具不用摆出来）。
// 面板主体量得到自己的尺寸，工具条在主体外面（格子的头部），两边隔着一层，所以用一张按面板 id 记的小表传话；
// 只有收 / 不收变了才通知，拖分隔线时不会每帧重画工具条。

const compact = new Set<string>()
const listeners = new Set<() => void>()

/** 面板主体在尺寸或设置变了时调用；卸载时传 false 清掉。 */
export function noteToolbarCompact(id: string, on: boolean): void {
  if (compact.has(id) === on) return
  if (on) compact.add(id)
  else compact.delete(id)
  for (const listener of listeners) listener()
}

export const toolbarCompactOf = (id: string): boolean => compact.has(id)

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useToolbarCompact = (id: string): boolean =>
  useSyncExternalStore(
    subscribe,
    () => toolbarCompactOf(id),
    () => false,
  )
