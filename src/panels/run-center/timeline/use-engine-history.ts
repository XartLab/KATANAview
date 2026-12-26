// SPDX-License-Identifier: AGPL-3.0-only
import { joinHistory, trimHistory, type EngineHistory } from '@katanaview/market/wire/engine-history'
import { useEffect, useState } from 'react'
import type { EngineStore } from '../../../connections/service/engine'

/** 多久问一次服务。时间带看的是几分钟到几天，5 秒够跟得上（2026-12-26 定的）。 */
const POLL_MS = 5000
/** 接着问时往回多问这么久：另一个服务的记录十秒才落一次盘。 */
const OVERLAP_MS = 15_000

type Loaded = { store: EngineStore; span: number; history: EngineHistory; from: number; to: number }

/** 到 end 为止的 span 毫秒。拖出来、挪半窗的时刻带小数，协议只收整毫秒。 */
export function windowOf(end: number, span: number) {
  const to = Math.round(end)
  return { from: Math.max(0, Math.round(to - span)), to }
}

/** 最近 span 毫秒的运行记录（end 给了就是到那一刻为止），开着就一直更新，只问新的那点；页面藏起来时不问。 */
export function useEngineHistory(store: EngineStore, span: number, end: number | null) {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    let busy = false
    let kept: { history: EngineHistory; to: number } | null = null
    const load = async () => {
      if (busy || document.hidden || (kept && end !== null)) return
      busy = true
      try {
        const { from, to } = windowOf(end ?? Date.now(), span)
        const since = kept ? Math.max(from, Math.min(to, kept.to) - OVERLAP_MS) : from
        let history = await store.history(since, to)
        if (kept && since > from)
          history =
            kept.history.source === history.source
              ? trimHistory(joinHistory(kept.history, history), from)
              : await store.history(from, to)
        if (!live) return
        kept = { history, to }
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
