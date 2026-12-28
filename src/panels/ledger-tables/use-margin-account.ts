// SPDX-License-Identifier: AGPL-3.0-only
import type { AccountMarginView } from '@katanaview/market/wire/trading'
import type { Account, AccountSummary } from '@katanaview/ledger'
import { useSelector } from '@tanstack/react-store'
import { useEffect, useMemo } from 'react'
import type { PanelHost } from '../kit/host'
import { marginAccountId } from './position-risk'

// 账户的保证金快照由服务算好推来（margin.watch），一个账户只有一份：仓位表、账户页、图上仓位线、下单面板读的是同一份，界面不另算。

/** 看一个账户的快照；还没收到、断线、没有这个账户都是 null。 */
export function useMarginAccount(
  execution: PanelHost['execution'],
  accountId: string | null,
): AccountMarginView | null {
  useEffect(() => (accountId === null ? undefined : execution.margin.watch(accountId)), [execution, accountId])
  return useSelector(execution.store, (state) => (accountId === null ? null : (state.margins[accountId] ?? null)))
}

export type MarginViews = ReadonlyMap<string, AccountMarginView | null>

/**
 * 几个账户的快照一起看（仓位簿、图上的仓位线、运行中心）：键是账户，没记过资金的账户是 null，还没收到的没有这一键。
 * 只看能读的账户（marginAccountId）；交易所账户用它自己报的数，不在这里。
 */
export function useMarginViews(
  execution: PanelHost['execution'],
  accounts: readonly Account[],
  summaries: ReadonlyMap<string, AccountSummary>,
): MarginViews {
  const wanted = accounts.filter((account) => !account.venue && account.external?.provider !== 'engine')
  const ids = wanted.flatMap((account) => marginAccountId(account, summaries.get(account.id)) ?? [])
  const key = ids.join('\u0000')
  useEffect(() => {
    const stops = (key === '' ? [] : key.split('\u0000')).map((id) => execution.margin.watch(id))
    return () => {
      for (const stop of stops) stop()
    }
  }, [execution, key])
  const views = useSelector(execution.store, (state) => state.margins)
  const empty = wanted.filter((account) => !ids.includes(account.id)).map((account) => account.id)
  const emptyKey = empty.join('\u0000')
  return useMemo(() => {
    const out = new Map<string, AccountMarginView | null>(
      emptyKey === '' ? [] : emptyKey.split('\u0000').map((id) => [id, null]),
    )
    for (const id of key === '' ? [] : key.split('\u0000')) if (views[id] !== undefined) out.set(id, views[id])
    return out
  }, [views, key, emptyKey])
}
