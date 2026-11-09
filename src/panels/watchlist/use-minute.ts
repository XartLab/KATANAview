// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'

const TICK_MS = 1000
const MINUTE = 60_000

/**
 * 当前这一分钟的起点（毫秒时间戳）：开休市的状态都在整分钟上变（市场包的时段到分钟，rules.ts），所以只在跨过整分钟时才换值，
 * 自选的表一分钟才多重画一次，不是一秒一次。读的是浏览器的时钟（实盘行情的时间就是现在；测试车道拨时间时浏览器的时钟一起拨）。
 */
export function useMinute(): number {
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / MINUTE) * MINUTE)
  useEffect(() => {
    const timer = setInterval(() => {
      const next = Math.floor(Date.now() / MINUTE) * MINUTE
      setMinute((current) => (current === next ? current : next))
    }, TICK_MS)
    return () => clearInterval(timer)
  }, [])
  return minute
}
