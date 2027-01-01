// SPDX-License-Identifier: AGPL-3.0-only
import { createContext } from 'react'
import type { DatasetProvider } from '../../../connections/sources/sources'

// 看板里看过又切走的页留着不卸载（panels/analysis/board-keep.ts），它的取数停在这道门外：
// 定时重取到点了照样来问，等到切回来那一刻才真的发出去，手里的旧数一直画着。

export type PageGate = {
  /** 页亮出来是 true，切走是 false。 */
  open: (shown: boolean) => void
  shown: () => boolean
  /** 切回来时叫一声；不走 React 的状态，切页时各格不用为它重画。 */
  onShow: (listener: () => void) => () => void
  pass: <P extends Pick<DatasetProvider, 'query'>>(provider: P) => P
}

export function createPageGate(): PageGate {
  let shown = true
  const waiting = new Set<() => void>()
  const listeners = new Set<() => void>()
  const ready = (signal: AbortSignal) =>
    new Promise<void>((resolve, reject) => {
      const go = () => {
        signal.removeEventListener('abort', stop)
        resolve()
      }
      const stop = () => {
        waiting.delete(go)
        reject(signal.reason)
      }
      if (signal.aborted) return stop()
      signal.addEventListener('abort', stop, { once: true })
      waiting.add(go)
    })
  return {
    shown: () => shown,
    onShow: (listener) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    open: (next) => {
      if (shown === next) return
      shown = next
      if (!shown) return
      const all = [...waiting]
      waiting.clear()
      for (const go of all) go()
      for (const listener of listeners) listener()
    },
    pass: (provider) => ({
      ...provider,
      query: async (dataset, params, signal) => {
        if (!shown) await ready(signal)
        return provider.query(dataset, params, signal)
      },
    }),
  }
}

/** 这一格在看板的哪一页里；不在会留页的看板里是 null，取数不经过门。 */
export const PageGateContext = createContext<PageGate | null>(null)
