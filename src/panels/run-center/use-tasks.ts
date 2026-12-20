// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import { tasksClient, type Run, type TasksView } from '../../connections/sources/tasks'

/** 多久读一次任务与运行：起步值（待定，#1981，没有实测），本机往返很快；有运行在跑时看得到步数一步步涨。 */
export const TASKS_POLL_MS = 1000

export type UseTasks = {
  /** null：还没读到（或读不到）。 */
  view: TasksView | null
  failed: boolean
  refresh: () => void
  /** 打开某次运行的记录（带每一步）；读不到是 null。 */
  detail: (runId: string) => Promise<Run | null>
}

/** 读本机服务里的任务与运行，面板开着时一直刷新。 */
export function useTasks(): UseTasks {
  const [view, setView] = useState<TasksView | null>(null)
  const [failed, setFailed] = useState(false)
  const alive = useRef(true)
  const refresh = useCallback(async () => {
    const next = await tasksClient.list()
    if (!alive.current) return
    setFailed(next === null)
    if (next) setView(next)
  }, [])
  useEffect(() => {
    alive.current = true
    const timer = setInterval(() => void refresh(), TASKS_POLL_MS)
    const first = setTimeout(() => void refresh(), 0)
    return () => {
      alive.current = false
      clearInterval(timer)
      clearTimeout(first)
    }
  }, [refresh])
  const detail = useCallback(async (runId: string) => {
    const result = await tasksClient.get(runId)
    return result.ok ? result.value : null
  }, [])
  return { view, failed, refresh: () => void refresh(), detail }
}
