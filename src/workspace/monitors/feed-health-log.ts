// SPDX-License-Identifier: AGPL-3.0-only
import { openSourceIds } from '../../connections/connect/connection'
import { now as clockNow } from '../../connections/clock'
import { feedEvents, feedRows, holdRows, type FeedRow } from '../../connections/sources/feed-health'
import { feedTraffic, type FeedTraffic } from '../../connections/sources/feed-traffic'
import { localService, type LocalServiceMonitor } from '../../connections/service/local-service'
import type { ServiceLinkState } from '../../connections/service/service-link'
import { serviceLink, serviceSources } from '../../connections/sources/service-sources'
import type { DataSource } from '../../connections/sources/source-types'
import { feedSourceId, log, registerFeedLabel, type LogStore } from '../../logging/log'
import { FLAP_WINDOW_MS } from './connection-sounds'
import type { ConsoleController } from '../store'

// 行情源的连接事件写进日志（#1666）：每个已开启的数据源的连上、断开、重连、出错、「没在更新」与恢复，来源是日志里该数据源自己的那一支
// （connections.data.<服务里的 id>），带原因。状态怎么算、事件怎么比都在 connections/feed-health.ts（日志面板顶上的摘要读同一份）。
// 照 connection-sounds.ts 的接法：本机服务、行情通道、数据源清单、用户开着的数据源、订阅数哪个变了就重算一遍；再加一个一秒的定时器，
// 因为「数据停了」没有事件可听，只有时间在走。

/** 多久检查一次「没在更新」：一秒（FEED_STALE_MS 是 25 秒，一秒的粒度够）。 */
export const FEED_CHECK_MS = 1000

export type FeedLogDeps = {
  monitor?: LocalServiceMonitor
  link?: { state(): ServiceLinkState; subscribe(listener: () => void): () => void }
  sources?: { list(): readonly DataSource[]; subscribe(listener: () => void): () => void }
  traffic?: Pick<FeedTraffic, 'snapshot' | 'subscribe'>
  sink?: LogStore
  now?: () => number
}

/** 主线程启动；返回停止的函数。 */
export function followFeedHealthLog(controller: ConsoleController, deps: FeedLogDeps = {}): () => void {
  const monitor = deps.monitor ?? localService
  const link = deps.link ?? serviceLink
  const sources = deps.sources ?? serviceSources
  const traffic = deps.traffic ?? feedTraffic
  const sink = deps.sink ?? log
  const now = deps.now ?? clockNow
  let previous = new Map<string, FeedRow>()
  /** 上一次起一直不在清单里的行：id → 开始缺席的时刻。 */
  const absent = new Map<string, number>()
  // 偏好里只看开着的数据源变了没有（别的偏好、工作区变了不用重算）。
  let opened = openSourceIds(controller.store.state.prefs.connections)

  const check = () => {
    const at = now()
    const rows = feedRows({
      sources: sources.list(),
      opened,
      service: monitor.get(),
      link: link.state(),
      traffic: traffic.snapshot(),
      now: at,
    })
    for (const row of rows) registerFeedLabel(row.rawId, row.name)
    // 一行从清单里消失，不一定是数据源被关了：服务断开或重启时连接列表（来自服务）是空的，之后才报回来（#1307）。
    // 服务没连上期间把上一次的行补回来、标成断开（holdRows）；服务连着时也要缺席满 FLAP_WINDOW_MS（connection-sounds 去抖用的同一个 10 秒）才写「不再监控」。
    const serviceUp = monitor.get().status === 'connected'
    const kept = holdRows([...previous.values()], rows, serviceUp)
    if (serviceUp) {
      const present = new Set(rows.map((row) => row.id))
      for (const [id, row] of previous) {
        if (present.has(id)) {
          absent.delete(id)
          continue
        }
        const since = absent.get(id) ?? at
        absent.set(id, since)
        if (at - since < FLAP_WINDOW_MS) kept.push(row)
        else absent.delete(id)
      }
    } else absent.clear()
    for (const event of feedEvents(previous, kept, at)) {
      registerFeedLabel(event.row.rawId, event.row.name)
      sink.write(event.level, feedSourceId(event.row.rawId), event.message)
    }
    previous = new Map(kept.map((row) => [row.id, row]))
  }

  const prefs = controller.store.subscribe(() => {
    const next = openSourceIds(controller.store.state.prefs.connections)
    if (next === opened) return
    opened = next
    check()
  })
  const stops = [monitor.subscribe(check), link.subscribe(check), sources.subscribe(check), traffic.subscribe(check)]
  const timer = setInterval(check, FEED_CHECK_MS)
  check()
  return () => {
    clearInterval(timer)
    prefs.unsubscribe()
    for (const stop of stops) stop()
  }
}
