// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import type { KeptRun } from './kept-model'

// 存下来比的回测放在浏览器本地，刷新后还在；几个窗口共用一份。

const KEY = 'katana.backtest.kept'
/** 最多留几份，多了丢最早的（起步值，待定）：一份约 9 KB，浏览器本地一共约 5 MB。 */
export const MAX_KEPT = 12

const isKept = (value: unknown): value is KeptRun => {
  const run = value as Partial<KeptRun> | null
  return (
    typeof run?.id === 'string' &&
    typeof run.title === 'string' &&
    typeof run.figures?.returnRate === 'number' &&
    run.figures.leverage !== undefined &&
    typeof run.exits === 'object' &&
    Array.isArray(run.curve)
  )
}

let raw: string | null = null
let kept: readonly KeptRun[] = []
const listeners = new Set<() => void>()

export function keptRuns(): readonly KeptRun[] {
  try {
    const text = localStorage.getItem(KEY)
    if (text !== raw) {
      raw = text
      const value: unknown = JSON.parse(text ?? '[]')
      kept = Array.isArray(value) ? value.filter(isKept) : []
    }
  } catch {
    kept = []
  }
  return kept
}

/** 存不下（隐私模式、配额满了）返回 false，由界面写出来。 */
function write(next: readonly KeptRun[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    return false
  }
  for (const listener of listeners) listener()
  return true
}

export const keepRun = (run: KeptRun): boolean =>
  write([...keptRuns().filter(({ id }) => id !== run.id), run].slice(-MAX_KEPT))
export const dropRun = (id: string): boolean => write(keptRuns().filter((run) => run.id !== id))

const subscribe = (listener: () => void) => {
  const onStorage = (event: StorageEvent) => event.key === KEY && listener()
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}
export const useKeptRuns = () => useSyncExternalStore(subscribe, keptRuns, keptRuns)
