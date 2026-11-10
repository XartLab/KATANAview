// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { formatTime } from '../time/format'
import { useDisplayZone } from '../time/use-display-zone'

// 底栏右端的时钟（组件卡 StatusBar）：走设置里的显示时区（#749），LCD 字体（font-lcd 角色）。
// 不在渲染里取时间：定时器每秒写一次状态。卡上写 Sixtyfour，字体没打包（decisions.md 2026-10-18 待用户定），先用已打包的 DM Mono。
export function StatusClock() {
  const zone = useDisplayZone()
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <time className="kc-status-clock" dateTime={new Date(now).toISOString()} title={zone}>
      {formatTime(now, false, zone)}
    </time>
  )
}
