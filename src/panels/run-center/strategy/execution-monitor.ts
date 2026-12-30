// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { orderKey } from './selection'
import type { AuditRow, BoardOrder, StrategyInstance } from './types'

export const venueOf = (ref: string) => parseSymbolRef(ref).venue?.id ?? ''
export const rejected = (row: BoardOrder) => ['REJECTED', 'DENIED'].includes(row.orderStatus)
export const canceled = (row: BoardOrder) => ['CANCELED', 'CANCELLED'].includes(row.orderStatus)
export const done = (row: BoardOrder) =>
  rejected(row) || canceled(row) || row.orderStatus === 'FILLED' || row.orderStatus === 'EXPIRED'

export type ExecutionRow = {
  order: BoardOrder
  key: string
  children: BoardOrder[]
  venue: string
  filled: string | null
  remaining: string | null
  percent: number | null
  last: number | null
  ack: number | null
  problem: 'rejected' | 'conflict' | 'expired' | 'cancel' | 'stalled' | null
}
export function executionRows(orders: readonly BoardOrder[], now: number, timeoutMs: number | null): ExecutionRow[] {
  const childMap = new Map<BoardOrder, BoardOrder[]>()
  const bad = new Set<BoardOrder>()
  function index(key: (o: BoardOrder) => string | undefined) {
    const map = new Map<string, BoardOrder>()
    for (const order of orders) {
      const id = key(order)
      if (!id) continue
      const existing = map.get(id)
      if (existing) {
        bad.add(order)
        bad.add(existing)
      } else map.set(id, order)
    }
    return map
  }
  const byId = index(orderKey)
  const byLedger = index((o) => o.ledgerId)
  for (const o of orders) {
    const p = o.parentLedgerId
      ? byLedger.get(o.parentLedgerId)
      : o.parentClientId
        ? byId.get(orderKey({ ...o, clientOrderId: o.parentClientId }))
        : null
    if (!p || p.orderSide !== o.orderSide || o.reduceOnly !== p.reduceOnly) continue
    if (bad.has(p) || p === o || p.instrumentId !== o.instrumentId || p.strategyId !== o.strategyId) {
      bad.add(o)
      continue
    }
    const children = childMap.get(p) ?? []
    children.push(o)
    childMap.set(p, children)
  }
  // 只合并可核实的子单。父单已报累计量时只对账，绝不再加一遍。
  const cache = new Map<BoardOrder, ReturnType<typeof parseDec>>()
  function amount(o: BoardOrder): ReturnType<typeof parseDec> {
    if (cache.has(o)) return cache.get(o) ?? null
    cache.set(o, null)
    const target = parseDec(o.quantity),
      own = parseDec(o.filledQty)
    if (bad.has(o) || !target?.gt(0) || !own?.gte(0) || own.gt(target)) return null
    const kids = childMap.get(o) ?? []
    let filled = own
    if (kids.length) {
      let sum = ZERO
      for (const k of kids) {
        const n = amount(k)
        if (n === null) return null
        sum = sum.plus(n)
      }
      if (sum.gt(target) || (!own.isZero() && !own.eq(sum))) return null
      filled = sum
    }
    if (o.orderStatus === 'FILLED' && !filled.eq(target)) return null
    cache.set(o, filled)
    return filled
  }
  return orders.map((order) => {
    const filled = amount(order)
    const children = childMap.get(order) ?? []
    const last = Math.max(order.tsLast ?? 0, ...children.map((c) => c.tsLast ?? 0)) || null
    const remaining = filled ? dec(order.quantity).minus(filled) : null
    const ack =
      !rejected(order) && order.ackAt != null && order.submittedAt != null && order.ackAt >= order.submittedAt
        ? order.ackAt - order.submittedAt
        : null
    const stalled =
      timeoutMs != null && timeoutMs > 0 && last != null && now - last >= timeoutMs && !done(order) && remaining?.gt(0)
    const problem = !filled
      ? 'conflict'
      : rejected(order)
        ? 'rejected'
        : order.orderStatus === 'EXPIRED'
          ? 'expired'
          : order.orderStatus === 'PENDING_CANCEL'
            ? 'cancel'
            : stalled
              ? 'stalled'
              : null
    return {
      order,
      key: orderKey(order),
      children,
      venue: venueOf(order.instrumentId),
      last,
      ack,
      problem,
      filled: filled ? canon(filled) : null,
      remaining: remaining ? canon(remaining) : null,
      percent: filled ? filled.div(order.quantity).times(100).toNumber() : null,
    }
  })
}

export type ExecutionIssue = {
  instance: StrategyInstance
  row?: ExecutionRow
  event?: AuditRow
  time: number | null
  problem: NonNullable<ExecutionRow['problem']>
}

export function executionIssues(instances: readonly StrategyInstance[], now: number, deadline: number | null) {
  const issues: ExecutionIssue[] = []
  for (const instance of instances) {
    for (const row of executionRows(instance.orders, now, deadline)) {
      if (row.problem) issues.push({ instance, row, problem: row.problem, time: row.order.rejectedAt ?? row.last })
    }
    for (const event of instance.audit) {
      if (!event.id.startsWith('reject:')) continue
      const same = instance.orders.filter(
        (order) =>
          order.clientOrderId === event.clientOrderId &&
          (!event.instrumentId || event.instrumentId === order.instrumentId),
      )
      // 网关记录没有品种时，同号委托可能属于不同市场，只有唯一匹配才可去重。
      if (same.length === 1 && rejected(same[0])) continue
      issues.push({ instance, event, time: event.time, problem: 'rejected' })
    }
  }
  const priority = { conflict: 0, cancel: 1, stalled: 2, rejected: 3, expired: 4 }
  return issues.sort((a, b) => priority[a.problem] - priority[b.problem] || (b.time ?? 0) - (a.time ?? 0))
}

export function venueQuality(rows: readonly ExecutionRow[]) {
  const groups = new Map<string, ExecutionRow[]>()
  for (const row of rows) {
    if (row.children.length) continue
    const group = groups.get(row.venue) ?? []
    group.push(row)
    groups.set(row.venue, group)
  }
  return [...groups].map(([venue, items]) => {
    const latencies = items.flatMap((i) => (i.ack === null ? [] : [i.ack])).sort((a, b) => a - b)
    const rate = (fn: (row: ExecutionRow) => boolean) => (100 * items.filter(fn).length) / items.length
    return {
      venue,
      orders: items.length,
      fillRate: rate((i) => i.filled !== null && dec(i.filled).gt(0)),
      fullRate: rate((i) => i.remaining === '0'),
      cancelRate: rate((i) => canceled(i.order)),
      rejectRate: rate((i) => rejected(i.order)),
      open: items.filter((i) => !done(i.order)).length,
      filled: items.filter((i) => i.order.orderStatus === 'FILLED').length,
      canceled: items.filter((i) => canceled(i.order) || i.order.orderStatus === 'EXPIRED').length,
      rejected: items.filter((i) => rejected(i.order)).length,
      ackCount: latencies.length,
      p95: latencies[Math.ceil(latencies.length * 0.95) - 1] ?? null,
    }
  })
}
