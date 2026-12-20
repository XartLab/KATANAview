// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import { monitorClient, type MonitorView } from '../../connections/service/monitor'

/** 多久读一次现状：起步值（待定，没有实测，#1996），本机往返很快；服务端 5 秒刷新一次状态、引擎每帧都推，读得比它们勤一点。 */
export const MONITOR_POLL_MS = 1000

export type UseMonitor = {
  /** null：还没读到（或读不到）。断线后留着最后一次读到的，由 failed 标出来。 */
  view: MonitorView | null
  failed: boolean
  refresh: () => void
}

export function useMonitor(): UseMonitor {
  const [view, setView] = useState<MonitorView | null>(null)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  const refresh = useCallback(async () => {
    const next = await monitorClient.view()
    if (!alive.current) return
    setFailed(next === null)
    if (next) setView(next)
  }, [])
  useEffect(() => {
    alive.current = true
    const timer = setInterval(() => void refresh(), MONITOR_POLL_MS)
    const first = setTimeout(() => void refresh(), 0)
    return () => {
      alive.current = false
      clearInterval(timer)
      clearTimeout(first)
    }
  }, [refresh])
  return { view, failed, refresh: () => void refresh() }
}
