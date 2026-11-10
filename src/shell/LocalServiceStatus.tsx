// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { Popover } from '@base-ui/react/popover'
import { RefreshCw } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { serviceLink } from '../connections/service-sources'
import { describeServiceStatus } from '../connections/connection-view'
import type { ServiceLinkState } from '../connections/service-link'
import { localService, type LocalServiceMonitor, type LocalServiceState } from '../connections/local-service'
import { Button } from '../ui/Button'
import { Led } from '../ui/Led'
import { StatusSegmentBody } from './StatusSegmentBody'

/** 本机服务的状态（变了重新渲染）；有组件在看的时候才定时检查。 */
export function useLocalService(monitor: LocalServiceMonitor = localService): LocalServiceState {
  return useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get)
}

/** 行情通道（主线程这条 WebSocket）的状态。 */
export const useServiceLink = (): ServiceLinkState =>
  useSyncExternalStore(serviceLink.subscribe, serviceLink.state, serviceLink.state)

// 底栏的 SERVICE 段（决策记录 0020，#380；原来在顶栏右上角，#1097 挪到底栏）：状态灯 + 点阵键名 + 延迟毫秒数，点开是一个小弹出层：
// 状态、版本、行情通道；出问题时灯变色（本机服务或行情通道里更糟的那个），弹出层里写怎么办，给「重新检查」。
// 读数只写真值：连上了写最近一次健康检查的毫秒数，没连上写当前状态那一个词，不放占位数字。灯只表达真实状态，不装在线。
// 连接的汇总在旁边的 FEEDS 段，不在这个弹层里。弹出层照 TradingView / OpenMarket 的小浮层（k-pop）。
export function LocalServiceStatus({
  monitor,
  onOpen,
}: {
  monitor?: LocalServiceMonitor
  /** 打开连接窗。 */
  onOpen: () => void
}) {
  const { t } = useLingui()
  const service = useLocalService(monitor)
  const link = useServiceLink()
  const view = describeServiceStatus(service, link)
  const refresh = () => (monitor ?? localService).refresh()
  const value = service.status === 'connected' ? `${Math.round(service.latencyMs)}ms` : view.rows[0].value
  return (
    <Popover.Root>
      <Popover.Trigger className="kc-status-seg kc-status-service" aria-label={view.label} title={view.hint}>
        <StatusSegmentBody led={view.tone} name="SERVICE" value={value} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner className="kc-menu-positioner" side="top" align="end" sideOffset={6}>
          <Popover.Popup className="k-pop kc-service-pop" aria-label={t`本机服务`}>
            <div className="kc-service-pop-head">
              <Led state={view.tone} label={view.label} />
              <b>{t`本机服务`}</b>
            </div>
            <dl className="kc-service-pop-rows">
              {view.rows.map((row) => (
                <div key={row.label}>
                  <dt>{row.label}</dt>
                  <dd data-tone={row.tone}>{row.value}</dd>
                </div>
              ))}
            </dl>
            {view.advice && (
              <p className="kc-service-pop-advice" data-tone={view.tone} role="status">
                {view.advice}
              </p>
            )}
            <div className="kc-service-pop-foot">
              {view.recheck && (
                <Button size="sm" onClick={refresh}>
                  <RefreshCw aria-hidden="true" />
                  {t`重新检查`}
                </Button>
              )}
              <Popover.Close className="k-btn sm" onClick={() => onOpen()}>
                {t`管理连接…`}
              </Popover.Close>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  )
}
