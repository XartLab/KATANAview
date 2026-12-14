// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { MONITOR_SOURCES } from '../../analysis/monitor-feed'
import { inboxClient, type InboxEntry } from '../../connections/inbox'

// 看板「监控通知」格（#2847）的取数：读本机服务的收件箱，只读价格告警与 A 股异动两个来源，不另开数据源；已读状态就是收件箱那一份。
// 收件箱面板的 useInbox 在 panels/inbox 里（面板之间不互相引入），它一次只读一个来源、一页 50 条，这里要两个来源、一页取满，所以另写这一小段。

/**
 * 多久拉一次：5 秒。A 股异动在服务里 30 秒才认一轮（cn-watch.ts 的 CN_WATCH_INTERVAL_MS），价格告警触发时页面自己有提示音与弹出提示，
 * 这一格晚几秒不误事；比收件箱面板的 1.5 秒（CHAT_IDLE_MS）慢，看板上同时开几格也不挤。起步值，待定（没有实测）。
 */
const MONITOR_POLL_MS = 5_000
/** 拉不到（没连上本机服务）以后多久再试：同收件箱面板的 CHAT_RETRY_MS 的量级，起步值。 */
const RETRY_MS = 3_000
/**
 * 每个来源取多少条：服务一页的上限（packages/service/src/inbox/store.ts 的 MAX_LIMIT）。一天的异动多过这个数时只看得到最近的这些，
 * 格子里照实写「只列最近的」（见 cutoff）。
 */
const LIMIT = 200

export type MonitorFeed = {
  /** 两个来源合起来的条目；还没拉到过是 null。 */
  entries: readonly InboxEntry[] | null
  /** 最近一次拉不到。 */
  failed: boolean
  /** 有来源还有更旧的没取到时，取到的最早一刻（毫秒，取各来源里最晚的那个）：比它早的可能缺；都取全了是 null。 */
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
      const pages = await Promise.all(MONITOR_SOURCES.map((source) => inboxClient.list({ limit: LIMIT, source })))
      if (stopped) return
      const ok = pages.every((page) => page !== null)
      if (ok)
        setLoaded({
          entries: pages.flatMap((page) => page?.entries ?? []),
          cutoff: pages.reduce<number | null>((cut, page) => {
            const oldest = page?.hasMore ? page.entries.at(-1)?.ts : undefined
            return oldest === undefined ? cut : Math.max(cut ?? oldest, oldest)
          }, null),
          at: Date.now(),
        })
      setFailed(!ok)
      timer = setTimeout(() => void poll(), ok ? MONITOR_POLL_MS : RETRY_MS)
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
