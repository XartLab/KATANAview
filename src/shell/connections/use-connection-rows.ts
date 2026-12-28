// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  createConnectionVault,
  type ConnectionRows,
  type VaultFailure,
} from '../../connections/connect/connection-vault'
import { localService } from '../../connections/service/local-service'
import { onConnectionsSettled } from '../../workspace/monitors/connection-sync'
import { useServiceConnection } from './LocalServiceStatus'
import { useServiceSourceInfos } from './use-okx-account'

// 服务里每个连接的现状（GET /connections）：窗口打开、服务连上、数据源清单变了（账户通道连上 / 断开）、做完一个操作之后重新问一次。
// 问不到（没有服务、连不上）是 failure，列表照样画，只是账户 / 下单两条通道按状态机的说法写。

export type ServerRows = { rows: ConnectionRows | null; failure: VaultFailure | null; refresh: () => Promise<void> }

export function useConnectionRows(): ServerRows {
  const service = useServiceConnection()
  const infos = useServiceSourceInfos()
  const [state, setState] = useState<{ rows: ConnectionRows | null; failure: VaultFailure | null }>({
    rows: null,
    failure: null,
  })
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const refresh = useCallback(async () => {
    const endpoint = localService.endpoint()
    if (!endpoint) return
    const result = await createConnectionVault(endpoint).list()
    if (!alive.current) return
    setState(
      result.ok ? { rows: { vault: result.vault, rows: result.rows }, failure: null } : { rows: null, failure: result },
    )
  }, [])

  const connected = service.status === 'connected'
  useEffect(() => {
    if (connected) void refresh()
  }, [connected, infos, refresh])

  // 连接列表的操作做完了（或列表换新了）：服务里谁连着、谁占着账户通道变了，重新问一次。
  useEffect(() => onConnectionsSettled(() => void refresh()), [refresh])

  // 本机进程（策略引擎）在起、在重启的那一会儿服务不推变化：过一会儿再问一次，稳定下来（running / failed / stopped）就不再问。
  // 3 秒是起步值（待定，没有实测）：python 起引擎通常要几秒。
  const settling = state.rows?.rows.some((row) => row.link === 'starting' || row.link === 'restarting') ?? false
  useEffect(() => {
    if (!connected || !settling) return
    const timer = setTimeout(() => void refresh(), 3000)
    return () => clearTimeout(timer)
  }, [connected, settling, state, refresh])

  // 服务没连上时上次问到的不算数。
  return connected ? { ...state, refresh } : { rows: null, failure: null, refresh }
}
