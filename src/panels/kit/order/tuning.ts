// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'

/** 报告里正在拧的几个数，写在脚本的哪儿；trying 是拖到了多少，没在拖是 null。 */
export type Tuning = {
  script: string
  spots: readonly { start: number; end: number; trying: number | null }[]
}

let now: Tuning | null = null
const listeners = new Set<() => void>()

export function setTuning(next: Tuning | null): void {
  now = next
  for (const fn of listeners) fn()
}

function subscribe(fn: () => void) {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** 编辑器开着的正是这份脚本才给；改过一个字就不标，免得标错地方。 */
export const useTuning = (script: string): Tuning | null =>
  useSyncExternalStore(subscribe, () => (now?.script === script ? now : null))
