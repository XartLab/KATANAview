// SPDX-License-Identifier: AGPL-3.0-only
import type { EngineHistory } from '@katanaview/market/wire/engine-history'
import { useEffect, useState } from 'react'
import type { EngineStore } from '../../../connections/service/engine'

/** 多久问一次服务。时间带看的是几分钟到几天，5 秒够跟得上（2026-12-26 定的）。 */
const POLL_MS = 5000

type Loaded = { store: EngineStore; span: number; history: EngineHistory; from: number; to: number }

/** 最近 span 毫秒的运行记录（end 给了就是到那一刻为止），开着就一直更新；页面藏起来时不问。 */
export function useEngineHistory(store: EngineStore, span: number, end: number | null) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let busy = false
    const load = async () => {
      if (busy || document.hidden) return
      busy = true
      try {
        const to = end ?? Date.now()
        const from = Math.max(0, to - span)
        const history = await store.history(from, to)
        if (!live) return
        // 右端停在服务最后看到的那一刻：离现在不到一个接续间隔的空档不是断线。
        const seen = end === null ? Math.max(from + 1, ...history.engine.map((row) => row.until)) : to
        setLoaded({ store, span, history, from, to: to - seen <= 3000 ? seen : to })
        setError(null)
      } catch (cause) {
        if (live) setError(cause instanceof Error ? cause.message : String(cause))
      } finally {
        busy = false
      }
    }
    void load()
    const timer = setInterval(() => void load(), POLL_MS)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [store, span, end])
  return { loaded: loaded?.store === store ? loaded : null, error }
}
