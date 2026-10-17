// SPDX-License-Identifier: AGPL-3.0-only
import { useSyncExternalStore } from 'react'
import { serviceLink } from '../connections/service-sources'
import type { ServiceLinkState } from '../connections/service-link'
import {
  describeLocalService,
  localService,
  type LocalServiceMonitor,
  type LocalServiceState,
} from '../connections/local-service'
import { Led } from '../ui/Led'

/** 本机服务的状态（变了重新渲染）；有组件在看的时候才定时检查。 */
export function useLocalService(monitor: LocalServiceMonitor = localService): LocalServiceState {
  return useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get)
}

/** 行情通道（主线程这条 WebSocket）的状态。 */
export const useServiceLink = (): ServiceLinkState =>
  useSyncExternalStore(serviceLink.subscribe, serviceLink.state, serviceLink.state)

// 顶栏上的本机服务状态（决策记录 0020）：状态灯加一句话，照实说：已连接 / 正在连接 / 未连接（没有办法找到服务，空态）/ 连不上或已断开。
// 点一下打开连接窗，那里有详情。灯只表达真实状态，不装在线。
export function LocalServiceStatus({ monitor, onOpen }: { monitor?: LocalServiceMonitor; onOpen: () => void }) {
  const view = describeLocalService(useLocalService(monitor))
  return (
    <button type="button" className="kc-service-status" title={view.detail} onClick={onOpen}>
      <Led state={view.led} label={view.label} />
      <span>{view.label}</span>
    </button>
  )
}
