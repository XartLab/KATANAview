// SPDX-License-Identifier: AGPL-3.0-only
import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useEffect, useState } from 'react'
import { CHAT_IDLE_MS } from '../../connections/agent/chat-backend'
import { inboxClient, SOURCE_ALERTS } from '../../connections/agent/inbox'
import { settleOutages } from '../../connections/agent/inbox-outages'
import { monitorClient } from '../../connections/service/monitor'
import { sameDay } from '../../time/format'

// 顶栏菜单项的数字徽标（#2784）只接已有的计数源，没有来源的面板不给开（不编数）：
// - 收件箱：未读条数（本机服务的收件箱，connections/inbox.ts 的 unreadCount）；
// - 提醒：价格提醒触发后放进收件箱、还没读的条数（来源 alerts，同上的 sources[].unread）；
// - 运行中心：今天的监控事件条数（本机服务的监控，connections/monitor.ts 的 events，按显示时区算「今天」）。
// 「待确认」在顶栏上本来就有自己的按钮和数（PendingQueue），不是一个面板，这里不重复。

export type BadgeSource = 'inbox' | 'alerts' | 'monitor'

/** 面板种类 → 它的计数源与设置页上写的「数的是什么」。 */
export const MENU_BADGE_SOURCES: Readonly<Record<string, { source: BadgeSource; what: MessageDescriptor }>> = {
  inbox: { source: 'inbox', what: msg`未读消息` },
  alerts: { source: 'alerts', what: msg`未读的提醒` },
  runCenter: { source: 'monitor', what: msg`今天的监控事件` },
}

/** 每个计数源现在的数；读不到（没连本机服务）是 null，徽标不画、不写 0。 */
export type BadgeCounts = Readonly<Record<BadgeSource, number | null>>

const NONE: BadgeCounts = { inbox: null, alerts: null, monitor: null }

/**
 * 读开着的计数源：只读用得到的（没开徽标的不读）。节奏照收件箱面板（CHAT_IDLE_MS，use-inbox.ts），同一个服务、同一个接口，不另定一个数。
 * 监控一次读整份现状，跟收件箱同节奏。
 */
export function useBadgeCounts(wanted: ReadonlySet<BadgeSource>): BadgeCounts {
  const [counts, setCounts] = useState<BadgeCounts>(NONE)
  const inbox = wanted.has('inbox') || wanted.has('alerts')
  const monitor = wanted.has('monitor')
  useEffect(() => {
    if (!inbox && !monitor) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const poll = async () => {
      const [read, view] = await Promise.all([
        inbox ? inboxClient.list({ limit: 50 }) : Promise.resolve(null),
        monitor ? monitorClient.view() : Promise.resolve(null),
      ])
      if (stopped) return
      // 恢复了的断线不算未读：不用打开收件箱，角标也会消下去
      const page = read && settleOutages(read)
      const now = Date.now()
      setCounts({
        inbox: page ? page.unreadCount : null,
        alerts: page ? (page.sources.find((item) => item.source === SOURCE_ALERTS)?.unread ?? 0) : null,
        monitor: view ? view.events.filter((event) => sameDay(event.at, now)).length : null,
      })
      timer = setTimeout(() => void poll(), CHAT_IDLE_MS)
    }
    void poll()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [inbox, monitor])
  return counts
}
