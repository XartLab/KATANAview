// SPDX-License-Identifier: AGPL-3.0-only
import {
  arrivalBook,
  canon,
  dec,
  exitLegOf,
  orderNode,
  parseDec,
  ZERO,
  type Dec,
  type InstrumentSpec,
  type Intent,
  type Order,
  type OrderNode,
  type Trade,
} from '@katanaview/ledger'

import type { OrderTableRow } from './ledger-view'

// 异常先看在途单，再看已拒绝或到期的委托。同级沿用用户看到的时间顺序。
export function attentionRank(
  row: Pick<OrderTableRow, 'unverified' | 'stalled' | 'stale' | 'state' | 'ended'>,
  node?: OrderProgress,
) {
  if (row.stalled || row.unverified || (!row.ended && row.stale) || node?.reason) return 0
  if (row.state === 'rejected' || row.state === 'expired') return 1
  return 2
}

/** 委托表与追踪窗共用的只读快照。冲突保留原委托，不报百分比和余量。 */
export type OrderProgress = Omit<OrderNode, 'children' | 'progress'> & {
  scope: 'parent' | 'child' | 'single' | 'conflict'
  progress: number | null
  remainingQty: string | null
  children: OrderProgress[]
  reason: 'mixed' | 'invalid' | 'overfill' | 'unlinked' | null
}

type Entry = {
  order: Order
  parent?: Entry
  children: Entry[]
  invalid?: boolean
  own?: Dec
  intentId?: string
}

function conflict(order: Order, reason: 'invalid' | 'mixed' | 'overfill'): OrderProgress {
  return {
    order,
    scope: 'conflict',
    reason,
    children: [],
    targetQty: order.qty,
    filledQty: order.filledQty,
    avgPrice: null,
    remainingQty: null,
    progress: null,
    slippage: { basis: null, slippage: { computable: false, reason: 'no_arrival' } },
  }
}

function indexOrders(orders: readonly Order[], trades: readonly Trade[]) {
  const entries = new Map<string, Entry>()
  for (const order of orders) {
    if (order.deletedAt !== null) continue
    const prior = entries.get(order.id)
    if (prior) prior.invalid = true
    else entries.set(order.id, { order, children: [] })
  }
  for (const item of entries.values()) {
    const { order } = item
    const parent = order.parentId && entries.get(order.parentId)
    if (!parent || order.side !== parent.order.side || exitLegOf(order)) continue
    if (
      !order.accountId ||
      !order.instrument ||
      (order.side !== 'buy' && order.side !== 'sell') ||
      parent.order.accountId !== order.accountId ||
      parent.order.instrument !== order.instrument
    ) {
      item.invalid = true
      parent.invalid = true
      continue
    }
    parent.children.push(item)
    item.parent = parent
  }
  for (const trade of trades) {
    if (!trade.orderId || trade.kind !== 'fill' || trade.deletedAt !== null) continue
    const item = entries.get(trade.orderId)
    if (!item || (!item.parent && !item.children.length)) continue
    const { order } = item
    const qty = parseDec(trade.qty)
    if (
      !qty?.gt(0) ||
      trade.accountId !== order.accountId ||
      trade.instrument !== order.instrument ||
      trade.side !== order.side
    )
      item.invalid = true
    else item.own = (item.own ?? ZERO).plus(qty)
  }
  return entries
}

/** 子单成交必须能和逐笔明细对上。单张委托仍可读自己的已成量，不能拿它充当已核实的母单进度。 */
function summarize(
  item: Entry,
  rows: Map<string, OrderProgress>,
  intents: ReadonlyMap<string, Intent>,
  specs: ReadonlyMap<string, InstrumentSpec>,
  unlinked: boolean,
): OrderProgress {
  const { order, intentId } = item
  const target = parseDec(order.qty)
  const reported = parseDec(order.filledQty)
  if (item.invalid || !target?.gt(0) || !reported?.gte(0)) return conflict(order, 'invalid')
  const children: OrderProgress[] = []
  let filled = reported
  let avgPrice = parseDec(order.avgPrice)?.gt(0) ? order.avgPrice : null
  if (item.children.length) {
    if (item.own) return conflict(order, 'mixed')
    filled = ZERO
    let notional: Dec | null = ZERO
    for (const child of item.children) {
      const row = rows.get(child.order.id)!
      if (row.scope === 'conflict') return conflict(order, 'invalid')
      const qty = dec(row.filledQty)
      if (!row.children.length && !qty.eq(child.own ?? ZERO)) return conflict(order, 'invalid')
      children.push(row)
      filled = filled.plus(qty)
      if (qty.gt(0) && notional) notional = row.avgPrice ? notional.plus(qty.times(row.avgPrice)) : null
    }
    if (reported.gt(0) && !reported.eq(filled)) return conflict(order, 'mixed')
    avgPrice = notional && filled.gt(0) ? canon(notional.div(filled)) : null
  }
  if (filled.gt(target)) return { ...conflict(order, 'overfill'), filledQty: canon(filled) }
  // 已按层汇好数量和到达价来源。每单仅调用一次台账节点计算，不在每行重新扫描整张表或递归追溯。
  const node = orderNode(
    { ...order, intentId, filledQty: canon(filled), avgPrice },
    { orders: [], trades: [], intents, specs },
  )
  return {
    ...node,
    order,
    children,
    // 台账进度只保留六位小数。币种首档、末档不能因此显示成未成交或全部成交。
    progress:
      (node.progress === 1 || node.progress === 0) && filled.gt(0) && filled.lt(target)
        ? Math.min(1 - Number.EPSILON, Number(canon(filled.div(target))))
        : node.progress,
    remainingQty: canon(target.minus(filled)),
    scope: children.length ? 'parent' : item.parent ? 'child' : 'single',
    reason: unlinked ? 'unlinked' : null,
  }
}

export function buildOrderProgress(
  orders: readonly Order[],
  trades: readonly Trade[],
  intents: ReadonlyMap<string, Intent>,
  specs: ReadonlyMap<string, InstrumentSpec>,
): Map<string, OrderProgress> {
  const entries = indexOrders(orders, trades)
  const queue = [...entries.values()].filter((item) => !item.parent)
  // 正序传递最近的到达价，倒序汇总子单。环及其下游从根不可达，一律不算。
  for (const item of queue) {
    const { order } = item
    const intent = order.intentId ? intents.get(order.intentId) : undefined
    const book = arrivalBook(intent?.arrival)
    item.intentId =
      intent &&
      intent.deletedAt === null &&
      intent.accountId === order.accountId &&
      intent.instrument === order.instrument &&
      parseDec(book?.bid)?.gt(0) &&
      parseDec(book?.ask)?.gt(0)
        ? intent.id
        : item.parent?.intentId
    item.children.sort((a, b) => a.order.createdAt - b.order.createdAt || a.order.id.localeCompare(b.order.id))
    for (const child of item.children) queue.push(child)
  }
  const rows = new Map<string, OrderProgress>()
  for (const item of queue.reverse()) {
    const { id, parentId } = item.order
    rows.set(id, summarize(item, rows, intents, specs, !!parentId && !entries.has(parentId)))
  }
  for (const [id, item] of entries) if (!rows.has(id)) rows.set(id, conflict(item.order, 'invalid'))
  return rows
}
