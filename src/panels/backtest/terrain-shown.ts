// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

const KEY = 'katana.backtest.terrain'
const listeners = new Set<() => void>()
let shown: boolean | null = null

const read = (): boolean => {
  try {
    shown ??= localStorage.getItem(KEY) !== 'off'
  } catch {
    shown ??= true
  }
  return shown
}

/** 参数地形开着没有，记在这个浏览器里。关着就不铺，不占 CPU。 */
export const useTerrainShown = (): boolean =>
  useSyncExternalStore((listener) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }, read)

export function showTerrain(next: boolean): void {
  shown = next
  try {
    localStorage.setItem(KEY, next ? 'on' : 'off')
  } catch {
    // 存不下就只管这一次。
  }
  for (const listener of listeners) listener()
}
