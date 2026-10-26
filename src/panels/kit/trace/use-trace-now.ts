// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'

/** 时间线的「现在」推进的间隔（毫秒）：每 250ms 推一次，进行中的条用 CSS 过渡补平，不按帧重渲染（#1068）。 */
export const TRACE_TICK_MS = 250

/** 当前时刻，active 时每 TRACE_TICK_MS 推进一次；不 active 时停在最后一次的值（回合结束后不再走）。 */
export function useTraceNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const refresh = () => setNow(Date.now())
    const first = setTimeout(refresh, 0)
    const timer = setInterval(refresh, TRACE_TICK_MS)
    return () => {
      clearTimeout(first)
      clearInterval(timer)
    }
  }, [active])
  return now
}
