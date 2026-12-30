// SPDX-License-Identifier: AGPL-3.0-only
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from '@katana-ui/react'
import { useLingui } from '@lingui/react/macro'
import { RefreshCw, Signal } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { serviceLink } from '../../connections/sources/service-sources'
import type { ConnectionSummary } from '../../connections/connect/connection-summary'
import { describeServiceStatus } from '../../connections/connect/connection-view'
import type { ServiceLinkState } from '../../connections/service/service-link'
import { localService, type LocalServiceMonitor, type LocalServiceState } from '../../connections/service/local-service'
import { Button, buttonClass } from '../../ui/Button'
import { Led } from '../../ui/Led'

/** 本机服务的状态（变了重新渲染）；有组件在看的时候才定时检查。 */
export function useLocalService(monitor: LocalServiceMonitor = localService): LocalServiceState {
  return useSyncExternalStore(monitor.subscribe, monitor.get, monitor.get)
}

// App 顶栏的汇总只关心连接状态与版本。每次心跳的延迟读数只让显示它的组件重画。
let connection: LocalServiceState | undefined
function connectionSnapshot(): LocalServiceState {
  const next = localService.get()
  if (next.status === 'connected' && connection?.status === 'connected' && connection.version === next.version)
    return connection
  connection = next
  return next
}

export function useServiceConnection() {
  return useSyncExternalStore(localService.subscribe, connectionSnapshot, connectionSnapshot)
}

/** 行情通道（主线程这条 WebSocket）的状态。 */
export const useServiceLink = (): ServiceLinkState =>
  useSyncExternalStore(serviceLink.subscribe, serviceLink.state, serviceLink.state)

// 顶栏右上角的本机服务状态（决策记录 0020，#380）：状态灯加一句话，平时是灰字，不抢眼。点开是一个小弹出层：状态、版本、行情通道；
// 出问题时灯变色（本机服务或行情通道里更糟的那个），弹出层里写怎么办，给「重新检查」。完整状态栏是 #352 第 11 条，另做。
// 灯只表达真实状态，不装在线；弹出层照 TradingView / OpenMarket 的小浮层（k-pop）。
export function LocalServiceStatus({
  monitor,
  summary,
  onOpen,
}: {
  monitor?: LocalServiceMonitor
  /** 所有连接的汇总（顶栏用）；不给就只说本机服务。药丸与弹层第一块说汇总里最差的那个，每个连接一行，点一行进它的设置。 */
  summary?: ConnectionSummary
  /** 打开连接窗；给了 connectionId 就直接落在那个连接的设置上。 */
  onOpen: (connectionId?: string) => void
}) {
  const { t } = useLingui()
  const service = useLocalService(monitor)
  const link = useServiceLink()
  const base = describeServiceStatus(service, link)
  const view = summary ? { ...base, tone: summary.tone, label: summary.label, hint: summary.hint } : base
  const compact = view.tone === 'ok' || (base.tone === 'ok' && view.tone === 'warn' && !!summary?.counts.marketOnly)
  const refresh = () => (monitor ?? localService).refresh()
  return (
    <Popover>
      <PopoverTrigger className="kc-service-status" title={view.hint} aria-label={view.label}>
        {compact ? (
          <Signal aria-hidden="true" size={16} />
        ) : (
          <>
            <span aria-hidden="true" className="kc-service-led">
              <Led state={view.tone} label={view.label} />
            </span>
            <span>{view.label}</span>
          </>
        )}
      </PopoverTrigger>
      <PopoverContent
        appearance={{ variant: 'menu' }}
        side="bottom"
        align="end"
        sideOffset={6}
        className="kc-service-pop"
        aria-label={t`本机服务`}
      >
        {summary && summary.rows.length > 0 && (
          <>
            <div className="kc-service-pop-head">
              <Led state={summary.tone} label={summary.label} />
              <b>{t`连接`}</b>
            </div>
            <ul className="kc-service-pop-conns">
              {summary.rows.map((row) => (
                <li key={row.id}>
                  <PopoverClose
                    className="kc-service-pop-conn"
                    onClick={() => onOpen(row.id)}
                    aria-label={t`${row.name}：${row.text}，打开设置`}
                  >
                    <Led state={row.tone} label={row.text} />
                    <span className="kc-service-pop-conn-name">{row.name}</span>
                    <span className="kc-service-pop-conn-state" data-tone={row.tone}>
                      {row.text}
                    </span>
                    {row.detail && <span className="kc-service-pop-conn-detail">{row.detail}</span>}
                  </PopoverClose>
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="kc-service-pop-head">
          <Led state={base.tone} label={base.label} />
          <b>{t`本机服务`}</b>
        </div>
        <dl className="kc-service-pop-rows">
          {base.rows.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd data-tone={row.tone}>{row.value}</dd>
            </div>
          ))}
        </dl>
        {base.advice && (
          <p className="kc-service-pop-advice" data-tone={base.tone} role="status">
            {base.advice}
          </p>
        )}
        <div className="kc-service-pop-foot">
          {base.recheck && (
            <Button size="sm" onClick={refresh}>
              <RefreshCw aria-hidden="true" />
              {t`重新检查`}
            </Button>
          )}
          <PopoverClose className={buttonClass({ size: 'sm' })} onClick={() => onOpen()}>
            {t`管理连接…`}
          </PopoverClose>
        </div>
      </PopoverContent>
    </Popover>
  )
}
