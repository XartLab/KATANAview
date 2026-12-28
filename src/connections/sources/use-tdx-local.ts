// SPDX-License-Identifier: AGPL-3.0-only
import { useCallback, useEffect, useState } from 'react'
import { localService } from '../service/local-service'
import { callTdxLocal, type TdxLocalState } from './tdx-local'

// 本地通达信连接的现状（GET /tdx-local）：路径存在服务里，行的灯看它。有这样的连接才问；每 15 秒重问一次（文件夹中途没了、U 盘拔了，灯要变）。
// state 是 undefined 是还没问到，null 是问了没问成（服务连不上）；refresh 在改了路径、测试、删除之后调，立刻重问。
const POLL_MS = 15_000

async function read(): Promise<TdxLocalState | null> {
  const endpoint = localService.endpoint()
  if (!endpoint) return null
  const result = await callTdxLocal(endpoint, 'GET')
  return result.ok ? result : null
}

export function useTdxLocal(
  active: boolean,
  connected: boolean,
): { state: TdxLocalState | null | undefined; refresh: () => Promise<void> } {
  const [state, setState] = useState<TdxLocalState | null | undefined>(undefined)
  const refresh = useCallback(async () => setState(await read()), [])
  useEffect(() => {
    if (!active || !connected) return
    let current = true
    const poll = () =>
      void read().then((next) => {
        if (current) setState(next)
      })
    poll()
    const timer = setInterval(poll, POLL_MS)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [active, connected])
  return { state, refresh }
}
