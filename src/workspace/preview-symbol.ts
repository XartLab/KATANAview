// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

// 初始化界面悬停时让工作台「看一眼」某个品种：只改画出来的，不进工作区、不落盘。

let current: string | null = null
const listeners = new Set<() => void>()

export function setPreviewSymbol(symbol: string | null): void {
  if (symbol === current) return
  current = symbol
  for (const listener of listeners) listener()
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
const snapshot = () => current
export const usePreviewSymbol = () => useSyncExternalStore(subscribe, snapshot, snapshot)
