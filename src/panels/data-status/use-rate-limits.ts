// SPDX-License-Identifier: AGPL-3.0-only
import { useEffect, useState } from 'react'
import { dataStatusClient, type RateStatus } from '../../connections/sources/data-status'

// 「限速排队」的数据（#3002）：面板开着、窗口在前台时每秒读一次本机服务的限频快照（GET /data-status/rate），切到后台就停。
// 间隔 1 秒的依据：界面上的等待与冷却按整秒写（向上取整），每秒读一次是不漏掉一个显示值的最粗间隔；读的是本机回环上一张很小的表，
// 不碰上游、不进仓库（同面板其余部分「只在刷新时读」不冲突：那些是事件驱动的，排队与倒计时是按秒变的）。
export const RATE_POLL_MS = 1000

export type RateLimitsState = {
  /** 还没读到过是 null。 */
  status: RateStatus | null
  /** 最近一次读不到（没连上服务，或服务还没有这个接口）。 */
  failed: boolean
}

export function useRateLimits(): RateLimitsState {
  const [state, setState] = useState<RateLimitsState>({ status: null, failed: false })
  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    // 一次只读一份：读到一半切回前台时不另起一条。
    let reading = false
    const tick = async () => {
      timer = undefined
      if (document.visibilityState !== 'visible' || reading) return
      reading = true
      const next = await dataStatusClient.rate()
      reading = false
      if (stopped) return
      // 读不到时留着上一份，但标出读不到：界面写原因，不把旧数当新数。
      setState((prev) => (next ? { status: next, failed: false } : { status: prev.status, failed: true }))
      timer = setTimeout(() => void tick(), RATE_POLL_MS)
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible' && timer === undefined) void tick()
    }
    void tick()
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return state
}
