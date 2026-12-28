// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState, useSyncExternalStore } from 'react'
import { now as clockNow } from '../clock'
import { feedRows, holdRows, type FeedRow } from './feed-health'
import { feedTraffic } from './feed-traffic'
import { localService, type LocalServiceMonitor, type LocalServiceState } from '../service/local-service'
import { serviceLink, serviceSources } from './service-sources'

/** 摘要里「几秒前」多久刷新一次：一秒，跟数据的最小间隔一个量级；停了就不走。 */
export const FEED_TICK_MS = 1000

const totalSubscriptions = (): number => {
  let total = 0
  for (const entry of feedTraffic.snapshot().values()) total += entry.subscriptions
  return total
}

/** 已开启的数据源的健康（变了重新渲染，每秒刷新一次「距今多久」）。opened 是用户开着的数据源 id。 */
export function useFeedHealth(
  opened: readonly string[],
  monitor: LocalServiceMonitor = localService,
): { rows: FeedRow[]; now: number; service: LocalServiceState } {
  const service = useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get)
  const link = useSyncExternalStore(serviceLink.subscribe, serviceLink.state, serviceLink.state)
  const sources = useSyncExternalStore(serviceSources.subscribe, serviceSources.list, serviceSources.list)
  // 订阅数变了马上刷新；数据帧到达不通知，靠下面的定时器每秒读一次。
  useSyncExternalStore(feedTraffic.subscribe, totalSubscriptions, () => 0)
  const [now, setNow] = useState(clockNow)
  useEffect(() => {
    const timer = setInterval(() => setNow(clockNow()), FEED_TICK_MS)
    return () => clearInterval(timer)
  }, [])
  const fresh = feedRows({ sources, opened, service, link, traffic: feedTraffic.snapshot(), now })
  // 服务没连上时连接列表是空的：服务连着时记下有哪些行，断开期间把它们补回来标成断开（holdRows）。
  const serviceUp = service.status === 'connected'
  const key = fresh.map((row) => row.id).join('|')
  const [held, setHeld] = useState<{ key: string; rows: FeedRow[] }>({ key: '', rows: [] })
  if (serviceUp && held.key !== key) setHeld({ key, rows: fresh })
  return { rows: holdRows(held.rows, fresh, serviceUp), now, service }
}
