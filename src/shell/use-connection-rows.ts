// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useRef, useState } from 'react'
import { createConnectionVault, type ConnectionRows, type VaultFailure } from '../connections/connection-vault'
import { localService } from '../connections/local-service'
import { onAccountChannelSettled } from '../workspace/account-channel'
import { useLocalService } from './LocalServiceStatus'
import { useServiceSourceInfos } from './use-okx-account'

// 服务里每个连接的现状（GET /connections）：窗口打开、服务连上、数据源清单变了（账户通道连上 / 断开）、做完一个操作之后重新问一次。
// 问不到（没有服务、连不上）是 failure，列表照样画，只是账户 / 下单两条通道按状态机的说法写。

export type ServerRows = { rows: ConnectionRows | null; failure: VaultFailure | null; refresh: () => Promise<void> }

export function useConnectionRows(): ServerRows {
  const service = useLocalService()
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

  // 「连接」「断开」告诉服务的操作做完了：服务里谁连着、谁占着账户通道变了，重新问一次。
  useEffect(() => onAccountChannelSettled(() => void refresh()), [refresh])

  // 服务没连上时上次问到的不算数。
  return connected ? { ...state, refresh } : { rows: null, failure: null, refresh }
}
