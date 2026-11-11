// SPDX-License-Identifier: AGPL-3.0-only
import { useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import type { ConnectionSummary } from '../connections/connection-summary'
import { describeServiceStatus } from '../connections/connection-view'
import type { LocalServiceMonitor } from '../connections/local-service'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'
import { zoneOffsetLabel } from '../time/zone'
import { Led } from '../ui/Led'
import { APP_VERSION } from './app-info'
import { useLocalService, useServiceLink } from './LocalServiceStatus'

// 底部状态栏（#749，对齐表 ATAS X 第 11 节第 40、41 行）：ATAS 主窗口常驻一条状态栏写服务器与数据源的连接状态，旁边是平台版本号
// （help.atas.net 的 Main windows of ATAS，2026-11-11 读；那一页只列了有哪几样，没有尺寸与位置，样子待核对）。
// 我们这条：左边本机服务一颗灯、每个开着的连接一颗灯加名字，点一颗打开连接窗并落在那个连接上；右边是按显示时区走的时钟、时区偏移、版本号。
// 灯不另判一遍：连接的灯直接用顶栏药丸那份汇总（connection-summary.ts 的 rows，跟连接卡片同一个归档函数），本机服务的灯用
// describeServiceStatus（顶栏药丸的弹层也是它）。没开的连接不列：状态栏说的是「现在连着什么、好不好」，没开的在连接窗里看。
// 这一版没做的（#749 里写了）：每个数据源的延迟（等 #746）、隐藏状态栏的开关、连接监视器。
// 高 24px：#749 定的（照 TradingView 底栏，具体值那张票标了待核对）。

/** 时钟一秒走一格。时刻放在状态里、由定时器写，不在渲染里取时间。 */
function useNow(): number | null {
  const [now, setNow] = useState<number | null>(null)
  useEffect(() => {
    const tick = () => setNow(Date.now())
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function StatusBar({
  summary,
  monitor,
  onOpen,
}: {
  summary: ConnectionSummary
  monitor?: LocalServiceMonitor
  /** 打开连接窗；给了连接 id 就落在那个连接上。 */
  onOpen: (connectionId?: string) => void
}) {
  const { t } = useLingui()
  const service = describeServiceStatus(useLocalService(monitor), useServiceLink())
  const zone = useDisplayZone()
  const now = useNow()
  const open = summary.rows.filter((row) => row.bucket !== 'off')
  return (
    <footer className="kc-statusbar" aria-label={t`状态栏`}>
      <button
        type="button"
        className="kc-statusbar-item"
        title={service.hint}
        onClick={() => onOpen()}
        data-tone={service.tone}
      >
        <Led small state={service.tone} label={service.label} />
        <span>{service.label}</span>
      </button>
      {open.map(({ name, text, ...row }) => (
        <button
          key={row.id}
          type="button"
          className="kc-statusbar-item"
          title={row.detail || text}
          aria-label={t`${name}：${text}`}
          data-tone={row.tone}
          onClick={() => onOpen(row.id)}
        >
          <Led small state={row.tone} label={text} />
          <span className="kc-statusbar-name">{name}</span>
        </button>
      ))}
      <span className="kc-spacer" />
      {now !== null && (
        <time className="kc-statusbar-clock" dateTime={new Date(now).toISOString()} aria-label={t`当前时间`}>
          {formatTime(now, false, zone)} <span className="kc-statusbar-zone">{zoneOffsetLabel(zone, now)}</span>
        </time>
      )}
      <span className="kc-statusbar-version" aria-label={t`版本`}>
        v{APP_VERSION}
      </span>
    </footer>
  )
}
