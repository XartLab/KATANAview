// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import { CHAT_IDLE_MS, CHAT_RETRY_MS } from '../../connections/agent/chat-backend'
import { inboxClient, type InboxEntry, type InboxPage } from '../../connections/agent/inbox'
import { settleOutages } from '../../connections/agent/inbox-outages'
import { mergePages } from './inbox-view'

// 收件箱的实况：照对话面板的节奏拉第一页（闲时 1.5 秒，出错 3 秒后再试），不另造推送；更旧的页点「更多」才取（before 翻页）。
// 本机服务连不上时只坏这一格：留着最后一次拉到的列表，写明停在什么时候（决策记录 0037 第 4 条）。

/** 一页多少条：起步值（待定，没有实测），跟旧的 Agent 报告格子一次拉的条数一样。 */
const PAGE = 50

export type InboxState = {
  /** 第一页（含未读总数与各来源的数）；还没拉到过是 null。 */
  page: InboxPage | null
  entries: readonly InboxEntry[]
  hasMore: boolean
  /** 最近一次拉不到（没连上本机服务）。 */
  failed: boolean
  updatedAt: number | null
  loadMore: () => void
  refresh: () => void
}

type Loaded = { source: string | null; page: InboxPage | null; older: readonly InboxEntry[]; olderMore: boolean | null }

export function useInbox(source: string | null): InboxState {
  const [loaded, setLoaded] = useState<Loaded>({ source, page: null, older: [], olderMore: null })
  const [failed, setFailed] = useState(false)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [nonce, setNonce] = useState(0)
  // 换了来源：前一个来源的列表不算数。
  const current = loaded.source === source ? loaded : { source, page: null, older: [], olderMore: null }

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const read = await inboxClient.list({ limit: PAGE, ...(source ? { source } : {}) })
      if (stopped) return
      const page = read && settleOutages(read)
      if (page) {
        setLoaded((prev) => ({ ...(prev.source === source ? prev : { older: [], olderMore: null }), source, page }))
        setUpdatedAt(Date.now())
        setFailed(false)
      } else setFailed(true)
      timer = setTimeout(() => void poll(), page ? CHAT_IDLE_MS : CHAT_RETRY_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [source, nonce])

  const first = current.page?.entries ?? []
  const entries = mergePages(first, current.older)
  const last = entries.at(-1)
  const hasMore = current.olderMore ?? current.page?.hasMore ?? false
  const loadMore = useCallback(() => {
    if (!last) return
    void inboxClient.list({ limit: PAGE, before: last.id, ...(source ? { source } : {}) }).then((older) => {
      if (!older) return
      setLoaded((prev) =>
        prev.source === source
          ? { ...prev, older: mergePages(prev.older, older.entries), olderMore: older.hasMore }
          : prev,
      )
    })
  }, [last, source])

  return {
    page: current.page,
    entries,
    hasMore,
    failed,
    updatedAt,
    loadMore,
    refresh: () => setNonce((value) => value + 1),
  }
}
