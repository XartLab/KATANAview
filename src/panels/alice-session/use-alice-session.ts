// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CHAT_IDLE_MS,
  CHAT_RETRY_MS,
  ChatGone,
  ChatMissing,
  chatBusy,
  type ChatBackend,
  type ChatSession,
  type ChatSnapshot,
} from '../../connections/agent/chat-backend'

// 一个会话的实况（#181）：拉快照、发问、停止、回答。照 OpenAlice 自己页面的做法（2026-10-10 读自其 useWebConversation，只照行为）：
// - 忙时 350 毫秒拉一次，闲时 1.5 秒；只收 revision 更新的快照，晚到的旧回复不会把对话倒回去。
// - 会话的进程没在跑（OpenAlice 重启过）就 open 一次，新进程的 revision 从头数，旧的作废再收。
// - 会话没了（删掉了）停下不拉，面板说清楚、给「新对话」。

const BUSY_MS = 350

export type AliceLive = {
  snapshot: ChatSnapshot | null
  /** 会话在 OpenAlice 里没了。 */
  missing: boolean
  /** 最近一次出的错（连不上、发不出去）；下一次拉到快照就清掉。 */
  error: string | null
  busy: boolean
  send: (message: string) => Promise<void>
  stop: () => Promise<void>
  respond: (requestId: string, optionId: string, text?: string) => Promise<void>
}

type State = { key: string; snapshot: ChatSnapshot | null; missing: boolean; error: string | null }

const fresh = (key: string): State => ({ key, snapshot: null, missing: false, error: null })

/** session 为空：还没有会话，什么也不拉（面板为了让输入框跨「开会话」不换掉，没会话时也走同一棵树，#1230）。 */
export function useAliceSession(client: ChatBackend, session: ChatSession | null): AliceLive {
  const wsId = session?.wsId ?? ''
  const sessionId = session?.sessionId ?? ''
  const key = session ? `${wsId}/${sessionId}` : ''
  // 拉到的东西记着是哪个会话的：换了会话，旧的不再显示（新的从头拉）。
  const [state, setState] = useState<State>(() => fresh(key))
  const live = state.key === key ? state : fresh(key)
  /** 这个会话收到的最新快照：只收 revision 更新的，换会话时清掉。 */
  const latest = useRef<ChatSnapshot | null>(null)
  const currentKey = useRef(key)

  const accept = useCallback((at: string, next: ChatSnapshot) => {
    if (latest.current && next.revision < latest.current.revision) return
    latest.current = next
    setState({ key: at, snapshot: next, missing: false, error: next.error })
  }, [])
  const fail = useCallback((at: string, patch: Partial<Pick<State, 'missing' | 'error'>>) => {
    setState((prev) => ({ ...(prev.key === at ? prev : fresh(at)), ...patch }))
  }, [])

  useEffect(() => {
    currentKey.current = key
    if (!wsId && !sessionId) return
    // 每个会话自己的开关：换了会话，上一个会话还在路上的请求回来也不写。
    let active = true
    latest.current = null
    const at = `${wsId}/${sessionId}`
    const target = { wsId, sessionId }
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      let wait = chatBusy(latest.current?.phase) ? BUSY_MS : CHAT_IDLE_MS
      try {
        const next = await client.read(target, latest.current?.revision)
        if (active && next) accept(at, next)
      } catch (cause) {
        if (!active) return
        if (cause instanceof ChatMissing) {
          fail(at, { missing: true })
          return
        }
        if (cause instanceof ChatGone) {
          try {
            const reopened = await client.open(target)
            if (!active) return
            latest.current = null
            accept(at, reopened)
          } catch (reopen) {
            if (!active) return
            fail(at, { error: reopen instanceof Error ? reopen.message : String(reopen) })
            wait = CHAT_RETRY_MS
          }
        } else {
          fail(at, { error: cause instanceof Error ? cause.message : String(cause) })
          wait = CHAT_RETRY_MS
        }
      }
      if (active)
        timer = setTimeout(() => void poll(), chatBusy(latest.current?.phase) ? Math.min(wait, BUSY_MS) : wait)
    }
    void poll()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [client, key, wsId, sessionId, accept, fail])

  const run = async (action: () => Promise<ChatSnapshot>, report = true) => {
    try {
      const next = await action()
      if (currentKey.current === key) accept(key, next)
    } catch (cause) {
      if (report && currentKey.current === key)
        fail(key, { error: cause instanceof Error ? cause.message : String(cause) })
      throw cause
    }
  }
  const target = { wsId, sessionId }

  return {
    snapshot: live.snapshot,
    missing: live.missing,
    error: live.error,
    busy: chatBusy(live.snapshot?.phase),
    send: (message) =>
      session ? run(() => client.prompt(target, message), false) : Promise.reject(new Error('没有会话')),
    stop: () => (session ? run(() => client.abort(target)) : Promise.resolve()),
    respond: (requestId, optionId, text) =>
      session ? run(() => client.respond(target, requestId, optionId, text)) : Promise.reject(new Error('没有会话')),
  }
}
