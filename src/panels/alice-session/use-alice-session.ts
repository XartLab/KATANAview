import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AliceGone,
  AliceMissing,
  aliceBusy,
  type AliceClient,
  type AliceSession,
  type AliceSnapshot,
} from '../../connections/alice'

// 一个会话的实况（#181）：拉快照、发问、停止、回答。照 OpenAlice 自己页面的做法（2026-10-10 读自其 useWebConversation，只照行为）：
// - 忙时 350 毫秒拉一次，闲时 1.5 秒；只收 revision 更新的快照，晚到的旧回复不会把对话倒回去。
// - 会话的进程没在跑（OpenAlice 重启过）就 open 一次，新进程的 revision 从头数，旧的作废再收。
// - 会话没了（删掉了）停下不拉，面板说清楚、给「新对话」。

const BUSY_MS = 350
const IDLE_MS = 1500
/** 出错（连不上）后隔多久再试。 */
const RETRY_MS = 3000

export type AliceLive = {
  snapshot: AliceSnapshot | null
  /** 会话在 OpenAlice 里没了。 */
  missing: boolean
  /** 最近一次出的错（连不上、发不出去）；下一次拉到快照就清掉。 */
  error: string | null
  busy: boolean
  send: (message: string) => Promise<void>
  stop: () => Promise<void>
  respond: (requestId: string, optionId: string, text?: string) => Promise<void>
}

export function useAliceSession(client: AliceClient, session: AliceSession): AliceLive {
  const [snapshot, setSnapshot] = useState<AliceSnapshot | null>(null)
  const [missing, setMissing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<AliceSnapshot | null>(null)
  const alive = useRef(true)

  const accept = useCallback((next: AliceSnapshot) => {
    if (!alive.current || (current.current && next.revision < current.current.revision)) return
    current.current = next
    setSnapshot(next)
    setError(next.error)
  }, [])

  useEffect(() => {
    alive.current = true
    current.current = null
    setSnapshot(null)
    setMissing(false)
    setError(null)
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      let wait = aliceBusy(current.current?.phase) ? BUSY_MS : IDLE_MS
      try {
        const next = await client.read(session, current.current?.revision)
        if (next) accept(next)
      } catch (cause) {
        if (!alive.current) return
        if (cause instanceof AliceMissing) {
          setMissing(true)
          return
        }
        if (cause instanceof AliceGone) {
          try {
            const reopened = await client.open(session)
            current.current = null
            accept(reopened)
          } catch (reopen) {
            setError(reopen instanceof Error ? reopen.message : String(reopen))
            wait = RETRY_MS
          }
        } else {
          setError(cause instanceof Error ? cause.message : String(cause))
          wait = RETRY_MS
        }
      }
      if (alive.current)
        timer = setTimeout(() => void poll(), aliceBusy(current.current?.phase) ? Math.min(wait, BUSY_MS) : wait)
    }
    void poll()
    return () => {
      alive.current = false
      clearTimeout(timer)
    }
  }, [client, session.wsId, session.sessionId, accept])

  const run = useCallback(
    async (action: () => Promise<AliceSnapshot>) => {
      try {
        accept(await action())
      } catch (cause) {
        if (alive.current) setError(cause instanceof Error ? cause.message : String(cause))
        throw cause
      }
    },
    [accept],
  )

  return {
    snapshot,
    missing,
    error,
    busy: aliceBusy(snapshot?.phase),
    send: (message) => run(() => client.prompt(session, message)),
    stop: () => run(() => client.abort(session)),
    respond: (requestId, optionId, text) => run(() => client.respond(session, requestId, optionId, text)),
  }
}
