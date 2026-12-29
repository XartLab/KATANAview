// SPDX-License-Identifier: AGPL-3.0-only
import { useSelector } from '@tanstack/react-store'
import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  engineProcessPhase,
  engineProcessStore,
  requestEngineProcess,
  type EngineProcessPhase,
  type EngineProcessRow,
} from '../../connections/service/engine-process'
import type { Connection } from '../../connections/connect/connection'
import { localService } from '../../connections/service/local-service'
import { usePanelHost } from './host'

// 「策略引擎」连接的进程现状与起停：运行中心头上、账户面板空态共用。

/** 起停中问得勤一点，跑稳了放慢（起步值，待定）。 */
const BUSY_POLL_MS = 2000
const STEADY_POLL_MS = 10_000

export type EngineProcess = {
  connection: Connection
  phase: EngineProcessPhase
  row: EngineProcessRow | null
  /** 起停这一下没做成的原因；没有是空串。 */
  failure: string
  start: () => void
  stop: () => void
  /** 连接还记着「连着」而进程起不来：断开再连，服务重新起一次。 */
  restart: () => void
}

/** 还没有「策略引擎」连接是 null。 */
export function useEngineProcess(): EngineProcess | null {
  const host = usePanelHost()
  const connection = useSelector(host.store, (state) =>
    state.prefs.connections.find((item) => item.provider === 'engine'),
  )
  const { row } = useSyncExternalStore(engineProcessStore.subscribe, engineProcessStore.get, engineProcessStore.get)
  const status = () => localService.get().status
  const service = useSyncExternalStore(localService.subscribe, status, status)
  const [failure, setFailure] = useState('')
  const phase = engineProcessPhase(connection?.on === true, row)
  const configured = connection !== undefined
  useEffect(() => {
    if (!configured || service === 'checking') return
    const every = phase === 'running' || phase === 'off' ? STEADY_POLL_MS : BUSY_POLL_MS
    const ask = () => void requestEngineProcess(localService.endpoint(), undefined, undefined, 0)
    ask()
    const timer = setInterval(ask, every)
    return () => clearInterval(timer)
  }, [configured, service, phase])
  if (!connection) return null
  const set = (on: boolean) => {
    const result = host.connectionAction({ type: 'setOn', id: connection.id, on })
    setFailure(result.ok ? '' : (result.message ?? ''))
  }
  return {
    connection,
    phase,
    row,
    failure,
    start: () => set(true),
    stop: () => set(false),
    restart: () => {
      set(false)
      set(true)
    },
  }
}
