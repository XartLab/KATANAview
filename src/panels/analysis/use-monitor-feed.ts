// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { MONITOR_SOURCE } from '../../analysis/monitor-feed'
import { inboxClient, type InboxEntry } from '../../connections/agent/inbox'

// 看板「监控通知」格读 A 股异动的取数：只读收件箱的 cn-watch 来源，已读状态就是收件箱那一份；价格告警读告警镜像，不在这里。
// 收件箱面板的 useInbox 在 panels/inbox 里（面板之间不互相引入），它一页 50 条，这里要取满一页，所以另写这一小段。

/** 多久拉一次：服务 30 秒才认一轮异动（cn-watch.ts 的 CN_WATCH_INTERVAL_MS），5 秒足够；起步值。 */
const POLL_MS = 5_000
/** 拉不到以后多久再试，起步值。 */
const RETRY_MS = 3_000
/** 取多少条：服务一页的上限（inbox/store.ts 的 MAX_LIMIT）。一天的异动多过它时只看得到最近的。 */
const LIMIT = 200

export type MonitorFeed = {
  /** 还没拉到过是 null。 */
  entries: readonly InboxEntry[] | null
  /** 最近一次拉不到。 */
  failed: boolean
  /** 还有更旧的没取到时，取到的最早一刻（毫秒）：比它早的可能缺；取全了是 null。 */
  cutoff: number | null
  updatedAt: number | null
  refresh: () => void
}

type Loaded = { entries: readonly InboxEntry[]; cutoff: number | null; at: number }

export function useMonitorFeed(): MonitorFeed {
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [nonce, setNonce] = useState(0)

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const page = await inboxClient.list({ limit: LIMIT, source: MONITOR_SOURCE })
      if (stopped) return
      if (page)
        setLoaded({
          entries: page.entries,
          cutoff: page.hasMore ? (page.entries.at(-1)?.ts ?? null) : null,
          at: Date.now(),
        })
      setFailed(page === null)
      timer = setTimeout(() => void poll(), page ? POLL_MS : RETRY_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [nonce])

  return {
    entries: loaded?.entries ?? null,
    failed,
    cutoff: loaded?.cutoff ?? null,
    updatedAt: loaded?.at ?? null,
    refresh: () => setNonce((value) => value + 1),
  }
}
