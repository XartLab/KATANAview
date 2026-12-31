// SPDX-License-Identifier: AGPL-3.0-only
import type { Fee, FillSlippage, Intent, Ledger, Order, Trade } from '@katanaview/ledger'
import { canon, dec, exitLegOf, type InstrumentSpec } from '@katanaview/ledger'
import { readSpecs } from './ledger-view'

// 订单追踪对话框读台账、把滑点与费用写成字：纯函数与读取，组件在 OrderTraceDialog.tsx。

export type TraceData = {
  orders: Order[]
  trades: Trade[]
  intents: Map<string, Intent>
  specs: Map<string, InstrumentSpec>
}

/** 读追踪要的全部记录（不设上限：一笔单的链要全）。模块级函数，引用稳定。 */
export const readTraceData = (ledger: Ledger): TraceData => ({
  orders: ledger.queryAll({ kind: 'orders' }) as Order[],
  trades: ledger.queryAll({ kind: 'trades' }) as Trade[],
  intents: new Map((ledger.queryAll({ kind: 'intents' }) as Intent[]).map((intent) => [intent.id, intent])),
  specs: readSpecs(ledger),
})

// 到达价可能从母单继承。追踪数据包含所有账户，不能只核对最下面一张单。
export function validCostSource(order: Order, orders: ReadonlyMap<string, Order>, data: TraceData) {
  return costSource(order, orders, data) !== null
}

export function costSource(
  order: Order,
  orders: ReadonlyMap<string, Order | null>,
  data: Pick<TraceData, 'intents'>,
  strategy?: string,
) {
  let method: NonNullable<Order['slice']>['method']['kind'] | undefined
  const seen = new Set<string>()
  let current: Order | undefined | null = order
  while (current) {
    if (
      seen.has(current.id) ||
      current.deletedAt !== null ||
      current.accountId !== order.accountId ||
      current.instrument !== order.instrument ||
      current.side !== order.side
    )
      return null
    seen.add(current.id)
    if (current.slice) {
      if (method && method !== current.slice.method.kind) return null
      method = current.slice.method.kind
    }
    if (current.intentId) {
      const intent = data.intents.get(current.intentId)
      if (
        !intent ||
        intent.deletedAt !== null ||
        intent.accountId !== order.accountId ||
        intent.instrument !== order.instrument ||
        (strategy && intent.strategyId && intent.strategyId !== strategy)
      )
        return null
    }
    if (
      strategy &&
      current.by === 'strategy' &&
      !current.intentId &&
      current.comment?.trim() &&
      current.comment.trim() !== strategy
    )
      return null
    if (!current.parentId) return { method }
    if (exitLegOf(current)) return null
    current = orders.get(current.parentId)
  }
  return null
}

/** 滑点的基点：带符号（正 = 对我们不利），保留一位小数；算不出是 null。 */
export function slippageBps(slippage: FillSlippage): string | null {
  if (!slippage.slippage.computable) return null
  const value = dec(slippage.slippage.bps)
  const text = value.abs().toFixed(1)
  return `${value.gt(0) ? '+' : value.lt(0) ? '-' : ''}${text}`
}

/** 滑点的涨跌色：对我们不利（成本，正）用跌色，有利用涨色；0 与算不出不着色。 */
export function slippageTone(slippage: FillSlippage): 'up' | 'down' | undefined {
  if (!slippage.slippage.computable) return undefined
  const value = dec(slippage.slippage.bps)
  return value.gt(0) ? 'down' : value.lt(0) ? 'up' : undefined
}

/** 「0.1 USDT」；多笔费用用逗号连起来；没有费用是 null。 */
export function feeSummary(fees: readonly Fee[]): string | null {
  const parts = fees
    .filter((fee) => !dec(fee.amount).isZero())
    .map((fee) => `${canon(dec(fee.amount))} ${fee.currency}`)
  return parts.length === 0 ? null : parts.join(', ')
}
