// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import { useEffect, useRef, useState } from 'react'
import type { PanelHost } from '../kit/host'

// 请求只在同账户内合并。A 的请求还没返回时切到 B，B 立刻请求，A 的返回值丢弃。
export function marginReader(
  query: PanelHost['execution']['margin']['account'],
  accountId: string,
  receive: (value: AccountMarginView | null) => void,
) {
  let live = true
  let running = false
  let again = false
  const refresh = async () => {
    if (running) {
      again = true
      return
    }
    running = true
    try {
      do {
        again = false
        const result = await query(accountId)
        if (live) receive(result.ok && 'account' in result ? result.account : null)
      } while (live && again)
    } finally {
      running = false
    }
  }
  return {
    refresh,
    dispose: () => {
      live = false
    },
  }
}

// 读一个账户的保证金读数（margin.account，网关算）。trigger 变了（台账、执行状态、持仓实时价）才重读。
export function useMarginAccount(
  execution: PanelHost['execution'],
  accountId: string | null,
  trigger: unknown,
): AccountMarginView | null {
  const [view, setView] = useState<{ id: string; value: AccountMarginView | null } | null>(null)
  const reader = useRef<ReturnType<typeof marginReader> | null>(null)
  useEffect(() => {
    if (accountId === null) return
    const current = marginReader(execution.margin.account, accountId, (value) => setView({ id: accountId, value }))
    reader.current = current
    return () => {
      current.dispose()
      reader.current = null
    }
  }, [execution, accountId])
  useEffect(() => {
    void reader.current?.refresh()
  }, [execution, accountId, trigger])
  return view && view.id === accountId ? view.value : null
}
