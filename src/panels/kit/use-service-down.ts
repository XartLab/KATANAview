// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { localService, type LocalServiceState } from '../../connections/service/local-service'
import type { ServiceLinkState } from '../../connections/service/service-link'
import { serviceLink } from '../../connections/sources/service-sources'

/**
 * 本机服务断了（#3881）：健康检查报断开（排除网页版未登记 401），或服务 WebSocket 链路正在重连 / 被拒 / 版本不合。
 * 静态网页（absent）与初始探测（checking + idle）不算断线，免得在没有本机服务的环境或单测里误报。
 */
function isLocalServiceDisconnected(service: LocalServiceState, link: ServiceLinkState): boolean {
  if (service.status === 'disconnected' && !service.unregistered) return true
  if (service.status === 'absent') return false
  return link.status === 'retrying' || link.status === 'rejected' || link.status === 'incompatible'
}

const subscribe = (listener: () => void) => {
  const stopService = localService.subscribe(listener)
  const stopLink = serviceLink.subscribe(listener)
  return () => {
    stopService()
    stopLink()
  }
}

const snapshot = () => isLocalServiceDisconnected(localService.get(), serviceLink.state())

/** 订阅本机服务是否处于断开重连态。 */
export function useLocalServiceDisconnected(): boolean {
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
