// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import type { PanelHost } from '../kit/host'
import { readAccounts, readLiveOrders } from '../ledger-tables/ledger-view'

type Host = Pick<PanelHost, 'execution' | 'ledger'>

// 同一个执行客户端可能在多个账户面板出现，切页、重挂期间也不重复发送。
const pending = new WeakMap<Host['execution'], Set<string>>()

export async function cancelCurrentOrder(
  { execution, ledger }: Host,
  accountId: string,
  orderId: string,
  setBusy: (busy: boolean) => void,
): Promise<string | null> {
  const running = pending.get(execution) ?? new Set<string>()
  if (running.has(orderId)) return null
  const account = readAccounts(ledger).find((item) => item.id === accountId)
  if (!account || !execution.store.state.connected || !execution.tradable(account)) return t`当前账户暂不可撤单`
  if (!readLiveOrders(ledger).some((order) => order.accountId === accountId && order.id === orderId))
    return t`该委托已不在当前账户的挂单中`

  pending.set(execution, running)
  running.add(orderId)
  setBusy(true)
  try {
    // 交易锁下普通撤单和撤保护单的规则不同，由网关裁决。
    const result = await execution.cancel(orderId)
    return result.ok ? null : result.message
  } catch {
    return t`撤单失败，请核对委托状态`
  } finally {
    running.delete(orderId)
    setBusy(false)
  }
}
