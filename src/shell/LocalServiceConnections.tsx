import { Server } from 'lucide-react'
import { describeLocalService, type LocalServiceMonitor } from '../connections/local-service'
import { Led } from '../ui/Led'
import { useLocalService } from './LocalServiceStatus'

// 连接窗里的本机服务一节（决策记录 0020）：状态灯、说明、版本或原因。服务由桌面外壳拉起（或开发时单独起），这里不能开关。
export function LocalServiceConnections({ monitor }: { monitor?: LocalServiceMonitor }) {
  const view = describeLocalService(useLocalService(monitor))
  return (
    <div className="kc-table kc-connections kc-service-connections" role="table" aria-label="本机服务">
      <div role="row" className="kc-table-row is-head">
        <span role="columnheader">状态</span>
        <span role="columnheader">名称</span>
        <span role="columnheader">说明</span>
      </div>
      <div role="row" className="kc-table-row">
        <span role="cell">
          <Led state={view.led} label={view.label} />
        </span>
        <span role="cell" className="kc-connection-name">
          <Server aria-hidden="true" />
          <b>KATANA 本机服务</b>
          <small>{view.label}</small>
        </span>
        <span role="cell">{view.detail}</span>
      </div>
    </div>
  )
}
