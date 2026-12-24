// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import type { ChatDirectory, ChatSessionSummary } from '../../connections/agent/chat-backend'

// 会话历史的清单（#3022）：开着历史时按间隔从后端重取，别处（另一个浏览器、另一台设备）开的、改的、删的、正在写的都跟着变。
// 取不到时留着上一次的清单、把原因交给界面写在原处（外框不跳）；第一次就取不到才是出错态。

/** 开着历史时多久重取一次：起步值（待定，没有实测）。清单是本机服务内存里的，一次取很便宜；正在写的灯 3 秒内跟上。 */
export const LIST_POLL_MS = 3000
/** 搜索框停手多久再搜：起步值（待定），打字时不每个字都发一次。 */
export const QUERY_DEBOUNCE_MS = 200

export type SessionList = {
  /** null：还没取到过。 */
  rows: readonly ChatSessionSummary[] | null
  /** 这份清单是按哪个关键字搜的（搜索框变了、新结果还没到时，界面据此不把旧结果当新的）。 */
  query: string
  error: string | null
  loading: boolean
  refresh: () => void
}

type State = { rows: readonly ChatSessionSummary[] | null; query: string; error: string | null; loading: boolean }

export function useSessionList(directory: ChatDirectory | undefined, query: string): SessionList {
  const [state, setState] = useState<State>({ rows: null, query: '', error: null, loading: true })
  const [tick, setTick] = useState(0)
  const refresh = useCallback(() => setTick((value) => value + 1), [])

  useEffect(() => {
    if (!directory) return
    let active = true
    const controller = new AbortController()
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      setState((prev) => ({ ...prev, loading: true }))
      try {
        const rows = await directory.list(query, controller.signal)
        if (!active) return
        setState({ rows, query, error: null, loading: false })
      } catch (cause) {
        if (!active) return
        setState((prev) => ({
          ...prev,
          error: cause instanceof Error ? cause.message : String(cause),
          loading: false,
        }))
      }
      if (active) timer = setTimeout(() => void load(), LIST_POLL_MS)
    }
    // 关键字变了等停手再搜；刚打开或点了刷新立刻取。
    timer = setTimeout(() => void load(), query ? QUERY_DEBOUNCE_MS : 0)
    return () => {
      active = false
      controller.abort()
      clearTimeout(timer)
    }
  }, [directory, query, tick])

  return { ...state, refresh }
}
