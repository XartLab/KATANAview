// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { cleanFocus } from '../../analysis/brief/focus'

// 「最近用过」的关注方向（#3014）：三格共用一份，存在浏览器本地（只是个便利，丢了就从空的开始）。
// 最多 RECENT_MAX 个：主会话 2026-12-23 派活时定的（一排芯片在窄格子里也就放得下这么多）。读写都包 try/catch（隐私模式、配额满、被别的程序写坏）。

const KEY = 'katana.console.briefs.recentFocus'
export const RECENT_MAX = 5

/** 新用的方向放到最前，去掉重复的旧项，超出 RECENT_MAX 的从尾巴丢掉。纯函数。 */
export function pushRecent(list: readonly string[], value: string): string[] {
  const text = cleanFocus(value)
  if (!text) return [...list]
  return [text, ...list.filter((item) => item !== text)].slice(0, RECENT_MAX)
}

/** 从列表里拿掉一项（芯片上的 ×）。纯函数。 */
export const forgetRecent = (list: readonly string[], value: string): string[] => list.filter((item) => item !== value)

export function readRecent(storage: Pick<Storage, 'getItem'> = localStorage): string[] {
  try {
    const parsed: unknown = JSON.parse(storage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.flatMap((item) => cleanFocus(item) ?? []).slice(0, RECENT_MAX)
  } catch {
    return []
  }
}

export function writeRecent(list: readonly string[], storage: Pick<Storage, 'setItem'> = localStorage): void {
  try {
    storage.setItem(KEY, JSON.stringify(list.slice(0, RECENT_MAX)))
  } catch {
    // 存不了就不记
  }
}

// 三格共用一份：一格发了请求，另外两格的芯片跟着变（同一页里的订阅；别的窗口改了不跟，下次打开再读）。
const listeners = new Set<() => void>()
let cache: string[] | null = null
const current = () => (cache ??= readRecent())
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
function commit(next: string[]) {
  cache = next
  writeRecent(next)
  for (const listener of listeners) listener()
}

/** 最近用过的方向（最新的在前）。 */
export const useRecentFocus = (): readonly string[] => useSyncExternalStore(subscribe, current)

/** 发请求时记一个方向（空的不记）。 */
export const rememberFocus = (value: string): void => {
  if (cleanFocus(value)) commit(pushRecent(current(), value))
}

/** 芯片上的 ×：从最近里拿掉。 */
export const forgetFocus = (value: string): void => commit(forgetRecent(current(), value))
