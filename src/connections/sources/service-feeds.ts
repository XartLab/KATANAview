// SPDX-License-Identifier: AGPL-3.0-only
// 把本机服务的地址和数据源清单交到各个线程（#324）：主线程的链路连服务、watch 清单，同时把「地址加清单」用 {type:'service'} 发给
// 画图 Worker 与订单流 Worker（跟 {type:'replay'} 一个机制）；Worker 收到后自己换票据、建连接、断了自己重连，
// 用到才连（链路是惰性的）。地址变了（服务重启，端口与 token 都变）主线程的 LocalServiceMonitor 重新找到，再发一遍，Worker 的链路重建。
// 为什么不是主线程换票交给 Worker：那样 Worker 的重连要等主线程，主线程一卡就回来了，违背图表包决策记录 0006。
// 不碰 React 与 DOM。

import type { SourceInfo } from '@katanaview/market/wire/protocol'
import type { LocalServiceMonitor, ServiceEndpoint } from '../service/local-service'
import { serviceLink, serviceSources } from './service-sources'

/** 主线程发给 Worker 的消息：服务的地址（null 是没有服务）和服务报的数据源清单。 */
export type ServiceMessage = { type: 'service'; endpoint: ServiceEndpoint | null; sources: readonly SourceInfo[] }

/** Worker 收到：先放清单（sourceById 马上认得），再换地址。 */
export function applyServiceMessage(message: ServiceMessage): void {
  serviceSources.set(message.sources)
  serviceLink.setEndpoint(message.endpoint)
}

export type MessageTarget = { postMessage(message: ServiceMessage): void }

export type ServiceFeeds = {
  /** 新建了一个 Worker：把现在的地址和清单发给它。 */
  attach(target: MessageTarget): void
  stop(): void
}

/** startServiceFeeds 跟着的那个；没启动（Worker、没有服务的页面）是 null。 */
let followed: LocalServiceMonitor | null = null

/** 数据源清单正在路上：服务在查或已连上，清单还没到也没报错。刚打开页面的那几百毫秒是 true；服务不在、断了是 false。 */
export function sourcesArriving(): boolean {
  const status = followed?.get().status
  return (status === 'checking' || status === 'connected') && !serviceSources.received() && !serviceSources.listFailed()
}

/** sourcesArriving 变了通知。 */
export function subscribeSourcesArriving(listener: () => void): () => void {
  const stops = [serviceSources.subscribe(listener), followed?.subscribe(listener)]
  return () => {
    for (const stop of stops) stop?.()
  }
}

/**
 * 主线程启动：跟着 monitor 的地址走，连上了就 watch 清单，地址或清单变了发给所有已 attach 的 Worker。
 * 服务暂时连不上（health 失败）时地址留着，链路自己按退避重连；服务没了（没有办法找到）才清掉地址。
 */
export function startServiceFeeds(monitor: LocalServiceMonitor): ServiceFeeds {
  followed = monitor
  const targets = new Set<MessageTarget>()
  const message = (): ServiceMessage => ({
    type: 'service',
    endpoint: serviceLink.endpoint(),
    sources: serviceSources.infos(),
  })
  const broadcast = () => {
    const current = message()
    for (const target of targets) target.postMessage(current)
  }

  const follow = () => {
    const state = monitor.get()
    const endpoint = monitor.endpoint()
    if (state.status === 'connected' && endpoint) serviceLink.setEndpoint(endpoint)
    else if (state.status === 'absent') serviceLink.setEndpoint(null)
  }
  const stopMonitor = monitor.subscribe(follow)
  const stopWatch = serviceSources.watch()
  const stopSources = serviceSources.subscribe(broadcast)
  // 地址变了也要发（清单没变时 serviceSources 不会通知）。
  let last = serviceLink.endpoint()
  const stopLink = serviceLink.subscribe(() => {
    const now = serviceLink.endpoint()
    if (now?.url === last?.url && now?.token === last?.token) return
    last = now
    broadcast()
  })
  follow()

  return {
    attach(target) {
      targets.add(target)
      target.postMessage(message())
    },
    stop() {
      if (followed === monitor) followed = null
      stopMonitor()
      stopWatch()
      stopSources()
      stopLink()
      targets.clear()
    },
  }
}
