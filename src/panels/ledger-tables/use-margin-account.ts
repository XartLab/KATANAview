// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { useEffect, useRef, useState } from 'react'
import type { PanelHost } from '../kit/host'

// 读一个账户的保证金读数（margin.account，网关算）。不定时轮询：trigger 变了（台账、执行状态、这个账户持仓品种的实时价）才重读；
// 上一次还没回来时只记一笔，回来后再读一次，所以行情再快也最多同时一个请求在路上。换账户先清掉旧读数，不让上一个账户的数闪一下。

export function useMarginAccount(
  execution: PanelHost['execution'],
  accountId: string | null,
  trigger: unknown,
): AccountMarginView | null {
  const [view, setView] = useState<{ id: string; value: AccountMarginView | null } | null>(null)
  const refresh = useRef<(() => void) | null>(null)
  useEffect(() => {
    if (accountId === null) return
    // 合并请求只在同一个账户里做。若 A 的请求在途时切到 B，B 无需等 A 的清理回调。
    let live = true
    let running = false
    let again = false
    const load = async () => {
      if (running) {
        again = true
        return
      }
      running = true
      try {
        const result = await execution.margin.account(accountId)
        if (live) setView({ id: accountId, value: result.ok && 'account' in result ? result.account : null })
      } finally {
        running = false
        if (again && live) {
          again = false
          void load()
        }
      }
    }
    refresh.current = load
    return () => {
      live = false
      refresh.current = null
    }
  }, [execution, accountId])
  useEffect(() => {
    refresh.current?.()
  }, [execution, accountId, trigger])
  return view && view.id === accountId ? view.value : null
}
