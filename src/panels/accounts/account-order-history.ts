// SPDX-License-Identifier: AGPL-3.0-only
import type { Intent, Ledger, Order } from '@katanaview/ledger'

// queryAll 的空账户条件会查所有账户。先限定账户，再取全部状态的委托和网关拒绝记录。
export function readAccountOrders(ledger: Pick<Ledger, 'queryAll'>, accountId: string) {
  const orders = accountId ? (ledger.queryAll({ kind: 'orders', account: accountId }) as Order[]) : []
  const intents = accountId ? (ledger.queryAll({ kind: 'intents', account: accountId }) as Intent[]) : []
  const intentStrategy = new Map<string, string | null>()
  for (const intent of intents) if (intent.by === 'strategy') intentStrategy.set(intent.id, intent.strategyId)
  return { orders, rejected: intents.filter((intent) => intent.verdict === 'rejected'), intentStrategy }
}
