// SPDX-License-Identifier: AGPL-3.0-only
import { i18n, type MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import type { Intent, IntentBy, Ledger, Order } from '@katanaview/ledger'

// 谁下的单（#429 的 by）落到台账表上：订单、成交、仓位都能按策略实例看。策略单的名字取意图里的策略编号；
// 引擎写进台账的单（engine-ledger.ts）没有意图，by 是 strategy、备注是实例号，就用备注。别的来源不猜，旧单没有 by 读成「不可知」。

export type OwnerKind = IntentBy | 'unknown'
export type Owner = { kind: OwnerKind; name: string | null }

export const UNKNOWN_OWNER: Owner = { kind: 'unknown', name: null }

const KIND_NAMES: Record<Exclude<OwnerKind, 'strategy'>, MessageDescriptor> = {
  human: msg({ message: '手动', context: '下单来源' }),
  assistant_approved: msg({ message: '助手', context: '下单来源' }),
  external: msg({ message: '外部', context: '下单来源' }),
  unknown: msg({ message: '—', context: '下单来源' }),
}
const STRATEGY = msg({ message: '策略', context: '下单来源' })

/** 筛选与分组用的键：策略按名字分开，其余按来源。 */
export const ownerKey = (owner: Owner): string =>
  owner.kind === 'strategy' ? `strategy:${owner.name ?? ''}` : owner.kind

export const ownerText = (owner: Owner): string =>
  owner.kind === 'strategy' ? (owner.name ?? i18n._(STRATEGY)) : i18n._(KIND_NAMES[owner.kind])

/** 排序：策略在前按名字，然后手动、助手、外部，不可知最后。 */
export const ownerSort = (owner: Owner): string =>
  owner.kind === 'strategy'
    ? `0 ${owner.name ?? ''}`
    : `${['human', 'assistant_approved', 'external', 'unknown'].indexOf(owner.kind) + 1}`

export function orderOwner(
  order: Pick<Order, 'by' | 'intentId' | 'comment'>,
  intentStrategy: ReadonlyMap<string, string | null>,
): Owner {
  const by = order.by ?? null
  if (by === null) return UNKNOWN_OWNER
  if (by !== 'strategy') return { kind: by, name: null }
  const fromIntent = order.intentId ? intentStrategy.get(order.intentId) : undefined
  return { kind: 'strategy', name: fromIntent ?? (order.comment.trim() || null) }
}

export function intentOwner(intent: Pick<Intent, 'by' | 'strategyId'>): Owner {
  return intent.by === 'strategy' ? { kind: 'strategy', name: intent.strategyId } : { kind: intent.by, name: null }
}

/** 策略意图的编号：意图号 → 策略编号。只留策略单的（人工单量大，用不到）。 */
export function readIntentStrategies(ledger: Ledger): Map<string, string | null> {
  const map = new Map<string, string | null>()
  for (const intent of ledger.queryAll({ kind: 'intents' }) as Intent[])
    if (intent.by === 'strategy') map.set(intent.id, intent.strategyId)
  return map
}

/** 每张委托是谁下的：成交表按 orderId 查。 */
export function ownersByOrder(
  orders: readonly Order[],
  intentStrategy: ReadonlyMap<string, string | null>,
): Map<string, Owner> {
  return new Map(orders.map((order) => [order.id, orderOwner(order, intentStrategy)]))
}

/**
 * 仓位归哪个策略：这个账户这个品种上最近一张策略单的策略（orders 按时间倒序）。没有策略单的仓位是 null（「无策略」）。
 * 同一品种上几个策略都在下单时只认最近的那个，账户里的净仓位本来就分不开。
 */
export function positionStrategies(orders: readonly Order[], owners: ReadonlyMap<string, Owner>) {
  const map = new Map<string, string>()
  for (const order of orders) {
    const owner = owners.get(order.id)
    if (owner?.kind !== 'strategy' || owner.name === null) continue
    const key = `${order.accountId}\u0000${order.instrument}`
    if (!map.has(key)) map.set(key, owner.name)
  }
  return (accountId: string, instrument: string): string | null => map.get(`${accountId}\u0000${instrument}`) ?? null
}

/** 筛选条的选项：按 ownerSort 排，每项带行数。 */
export function ownerOptions<Row extends { owner: Owner }>(rows: readonly Row[]) {
  const counts = new Map<string, { owner: Owner; count: number }>()
  for (const row of rows) {
    const key = ownerKey(row.owner)
    const entry = counts.get(key)
    if (entry) entry.count += 1
    else counts.set(key, { owner: row.owner, count: 1 })
  }
  return [...counts.entries()]
    .map(([key, entry]) => ({ key, ...entry }))
    .sort((a, b) => (ownerSort(a.owner) < ownerSort(b.owner) ? -1 : ownerSort(a.owner) > ownerSort(b.owner) ? 1 : 0))
}

/** 按筛选条选的来源留行；空串是全部，选的来源表里已经没有了也回到全部。 */
export function filterByOwner<Row extends { owner: Owner }>(rows: readonly Row[], key: string): readonly Row[] {
  if (key === '' || !rows.some((row) => ownerKey(row.owner) === key)) return rows
  return rows.filter((row) => ownerKey(row.owner) === key)
}
