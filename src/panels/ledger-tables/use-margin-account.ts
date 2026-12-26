// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { Account, AccountSummary } from '@katanaview/ledger'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { PanelHost } from '../kit/host'
import { marginAccountId } from './position-risk'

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

export type MarginViews = ReadonlyMap<string, AccountMarginView | null>
const NO_VIEWS: MarginViews = new Map()

/**
 * 几个账户的保证金读数一起读（仓位簿、图上的仓位线、运行中心）：键是账户，没记过资金的账户是 null，还没读到的没有这一键。
 * 只读能读的账户（marginAccountId）；交易所账户用它自己报的数，不在这里。
 */
export function useMarginViews(
  execution: PanelHost['execution'],
  accounts: readonly Account[],
  summaries: ReadonlyMap<string, AccountSummary>,
  trigger: unknown,
): MarginViews {
  const wanted = accounts.filter((account) => !account.venue && account.external?.provider !== 'engine')
  const ids = wanted.flatMap((account) => marginAccountId(account, summaries.get(account.id)) ?? [])
  const key = ids.join('\u0000')
  const [views, setViews] = useState<MarginViews>(NO_VIEWS)
  const readers = useRef<ReturnType<typeof marginReader>[]>([])
  useEffect(() => {
    const list = key === '' ? [] : key.split('\u0000')
    readers.current = list.map((id) =>
      marginReader(execution.margin.account, id, (value) => setViews((old) => new Map(old).set(id, value))),
    )
    return () => {
      for (const reader of readers.current) reader.dispose()
      readers.current = []
    }
  }, [execution, key])
  useEffect(() => {
    for (const reader of readers.current) void reader.refresh()
  }, [execution, key, trigger])
  const empty = wanted.filter((account) => !ids.includes(account.id)).map((account) => account.id)
  const emptyKey = empty.join('\u0000')
  return useMemo(() => {
    const out = new Map<string, AccountMarginView | null>(
      emptyKey === '' ? [] : emptyKey.split('\u0000').map((id) => [id, null]),
    )
    for (const id of key === '' ? [] : key.split('\u0000')) if (views.has(id)) out.set(id, views.get(id)!)
    return out
  }, [views, key, emptyKey])
}
