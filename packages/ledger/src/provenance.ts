// SPDX-License-Identifier: AGPL-3.0-only
import type { Arrival, Intent, IntentBy, Order, StrategyVersion } from './types.ts'

// 一张委托是谁决定的（#429，调研 #428 第 3 节）：从委托上的 by / intentId 和它指向的意图读出来的派生视图，不存盘。
// 规矩：缺的字段读成 'unknown'（不可知），不猜一个值——旧来源（手工、导入、网关写意图之前下的单）没有 by，不默认算人；
// 没记到达价就是不可知，不拿成交价顶替；人工、助手、外部的单没有策略，明写 'none'，和「不知道有没有策略」分开。

export type Unknowable<T> = T | 'unknown'

export type OrderProvenance = {
  orderId: string
  by: Unknowable<IntentBy>
  intentId: string | null
  clientId: string | null
  /** none：这类单本来就没有策略；unknown：by 不知道，或策略单没记下版本。 */
  strategy: 'none' | 'unknown' | { strategyId: string | null; versionId: string; version: StrategyVersion | null }
  arrival: Unknowable<Arrival>
}

export function orderProvenance(
  order: Pick<Order, 'id' | 'by' | 'intentId' | 'clientId'>,
  intentOf: (id: string) => Intent | undefined,
  versionOf: (id: string) => StrategyVersion | undefined,
): OrderProvenance {
  const intent = order.intentId ? intentOf(order.intentId) : undefined
  const by: Unknowable<IntentBy> = order.by ?? intent?.by ?? 'unknown'
  let strategy: OrderProvenance['strategy'] = 'unknown'
  if (by === 'strategy') {
    const versionId = intent?.strategyVersionId
    if (versionId) strategy = { strategyId: intent.strategyId, versionId, version: versionOf(versionId) ?? null }
  } else if (by !== 'unknown') strategy = 'none'
  return {
    orderId: order.id,
    by,
    intentId: order.intentId ?? null,
    clientId: order.clientId ?? null,
    strategy,
    arrival: intent?.arrival ?? 'unknown',
  }
}
