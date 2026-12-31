// SPDX-License-Identifier: AGPL-3.0-only
import { canon, dec, parseDec, ZERO } from '@katanaview/ledger'
import { parseSymbolRef } from '@katanaview/market/catalog'
import { instanceKey, orderKey } from './selection'
import type { EngineIntervention } from '@katanaview/market/wire/engine'
import type { AuditRow, BoardOrder, StrategyInstance } from './types'

export const venueOf = (ref: string) => parseSymbolRef(ref).venue?.id ?? ''
export const rejected = (row: BoardOrder) => ['REJECTED', 'DENIED'].includes(row.orderStatus)
export const canceled = (row: BoardOrder) => ['CANCELED', 'CANCELLED'].includes(row.orderStatus)
export const done = (row: BoardOrder) =>
  row.endTime != null || rejected(row) || canceled(row) || row.orderStatus === 'FILLED' || row.orderStatus === 'EXPIRED'

function sinceReport(last: number | null, now: number) {
  return last != null && Number.isSafeInteger(last) && last >= 0 && Number.isSafeInteger(now) && now >= last
    ? now - last
    : null
}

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
  conflict?: 'duplicate' | 'parent' | 'quantity' | 'child' | 'total' | 'terminal'
  problem: 'rejected' | 'conflict' | 'expired' | 'cancel' | 'stalled' | null
}
export function executionRows(orders: readonly BoardOrder[], now: number, timeoutMs: number | null): ExecutionRow[] {
  const childMap = new Map<BoardOrder, BoardOrder[]>()
  const bad = new Map<BoardOrder, NonNullable<ExecutionRow['conflict']>>()
  function index(key: (o: BoardOrder) => string | undefined) {
    const map = new Map<string, BoardOrder>()
    for (const order of orders) {
      const id = key(order)
      if (!id) continue
      const existing = map.get(id)
      if (existing) {
        bad.set(order, 'duplicate')
        bad.set(existing, 'duplicate')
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
    if (o.parentClientId && o.parentClientId !== p.clientOrderId) {
      bad.set(o, 'parent')
      continue
    }
    if (bad.has(p) || p === o || p.instrumentId !== o.instrumentId || p.strategyId !== o.strategyId) {
      bad.set(o, 'parent')
      continue
    }
    const children = childMap.get(p) ?? []
    children.push(o)
    childMap.set(p, children)
  }
  // 只合并可核实的子单。父单已报累计量时只对账，绝不再加一遍。
  const cache = new Map<BoardOrder, ReturnType<typeof parseDec>>()
  const latest = new Map<BoardOrder, number>()
  function conflict(order: BoardOrder, reason: NonNullable<ExecutionRow['conflict']>) {
    bad.set(order, reason)
    return null
  }
  function amount(o: BoardOrder): ReturnType<typeof parseDec> {
    if (cache.has(o)) return cache.get(o) ?? null
    cache.set(o, null)
    latest.set(o, o.tsLast ?? 0)
    const target = parseDec(o.quantity),
      own = parseDec(o.filledQty)
    if (bad.has(o)) return null
    if (!target?.gt(0) || !own?.gte(0) || own.gt(target)) return conflict(o, 'quantity')
    const kids = childMap.get(o) ?? []
    let filled = own
    if (kids.length) {
      let sum = ZERO
      for (const k of kids) {
        const n = amount(k)
        // 最末级子单仍有回报时，不能把上层算法单误判为停滞。
        latest.set(o, Math.max(latest.get(o)!, latest.get(k) ?? 0))
        if (n === null) return conflict(o, 'child')
        sum = sum.plus(n)
      }
      if (sum.gt(target) || (!own.isZero() && !own.eq(sum))) return conflict(o, 'total')
      filled = sum
    }
    if (o.orderStatus === 'FILLED' && !filled.eq(target)) return conflict(o, 'terminal')
    cache.set(o, filled)
    return filled
  }
  return orders.map((order) => {
    const filled = amount(order)
    const children = childMap.get(order) ?? []
    const last = latest.get(order) || null
    const remaining = filled ? dec(order.quantity).minus(filled) : null
    const ack =
      !rejected(order) && order.ackAt != null && order.submittedAt != null && order.ackAt >= order.submittedAt
        ? order.ackAt - order.submittedAt
        : null
    // 模拟执行帧有自己的截止时刻。暂停和市场限制已有明确原因，不再将同一母单误报为无响应。
    const plan = order.executionPlan
    const clock = plan?.asOf ?? now
    const control = plan?.events
      .filter((event) => event.at <= clock)
      .sort((a, b) => a.at - b.at)
      .at(-1)
    const elapsed = sinceReport(last, clock)
    const stalled =
      (!control || control.kind === 'resume') &&
      timeoutMs != null &&
      timeoutMs > 0 &&
      elapsed != null &&
      elapsed >= timeoutMs &&
      !done(order) &&
      remaining?.gt(0)
    const problem = !filled
      ? 'conflict'
      : rejected(order)
        ? 'rejected'
        : order.orderStatus === 'EXPIRED'
          ? 'expired'
          : order.orderStatus === 'PENDING_CANCEL' && !done(order)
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
      conflict: bad.get(order),
      filled: filled ? canon(filled) : null,
      remaining: remaining ? canon(remaining) : null,
      percent: filled ? filled.div(order.quantity).times(100).toNumber() : null,
    }
  })
}

// 干预日志只有实例号，没有订单号。展示自本单提交后、同一代实例的回执，明确不当作订单事件。
export function interventionReceipts(
  records: readonly EngineIntervention[] | null | undefined,
  id: string,
  submittedAt: number | null | undefined,
) {
  if (!records) return { issue: 'unsupported', rows: [] } as const
  if (submittedAt == null || !Number.isSafeInteger(submittedAt)) return { issue: 'time', rows: [] } as const
  const mine = records.filter((record) => record.instance === id)
  const rebuilt = mine.some(
    (event) =>
      event.action === 'instance.create' &&
      event.outcome === 'succeeded' &&
      (event.recordedAt === null || event.recordedAt > submittedAt),
  )
  if (rebuilt) return { issue: 'rebuilt', rows: [] } as const
  const rows = mine
    .filter(
      (record) => record.recordedAt !== null && record.recordedAt >= submittedAt && record.action !== 'instance.create',
    )
    .sort((left, right) => right.recordedAt! - left.recordedAt!)
  return { issue: null, rows, undated: mine.filter((event) => event.recordedAt === null).length } as const
}

export type ExecutionIssue = {
  key: string
  instance: StrategyInstance
  row?: ExecutionRow
  event?: AuditRow
  time: number | null
  active: boolean
  /** 从最近回报到当前快照，不是提交耗时或撤单耗时。 */
  waitMs: number | null
  problem: NonNullable<ExecutionRow['problem']>
}

export function executionIssueCounts(issues: readonly ExecutionIssue[], instances: readonly StrategyInstance[] = []) {
  const active = issues.filter((issue) => issue.active)
  const robots = new Set(active.map((issue) => instanceKey(issue.instance)))
  for (const instance of instances) {
    if (instance.monitorReasons?.length) robots.add(instanceKey(instance))
  }
  return {
    active: active.length,
    history: issues.length - active.length,
    robots: robots.size,
  }
}

export function executionIssues(instances: readonly StrategyInstance[], now: number, deadline: number | null) {
  const issues = new Map<string, ExecutionIssue>()
  for (const instance of instances) {
    const robot = instanceKey(instance)
    for (const row of executionRows(instance.orders, now, deadline)) {
      if (!row.problem) continue
      const key = JSON.stringify([robot, 'order', row.key])
      const active = !done(row.order)
      const time = (rejected(row.order) ? row.order.rejectedAt : null) ?? row.order.endTime ?? row.last
      // 同一快照的重复单号仍是冲突，但只显示一行。时间相同时保留终态。
      const old = issues.get(key)
      if (old && ((old.time ?? -1) > (time ?? -1) || (old.time === time && !old.active))) continue
      issues.set(key, {
        key,
        instance,
        row,
        active,
        time,
        problem: row.problem,
        waitMs: active ? sinceReport(row.last, row.order.executionPlan?.asOf ?? now) : null,
      })
    }
    for (const event of instance.audit) {
      if (!event.id.startsWith('reject:')) continue
      if (event.instanceId != null && event.instanceId !== instance.id) continue
      if (event.accountId != null && event.accountId !== (instance.ledgerAccountId ?? instance.account)) continue
      const same = instance.orders.filter(
        (order) =>
          order.clientOrderId === event.clientOrderId &&
          (!event.instrumentId || event.instrumentId === order.instrumentId),
      )
      // 网关记录没有品种时，同号委托可能属于不同市场，只有唯一匹配才可去重。
      if (same.length === 1 && rejected(same[0])) {
        const match = issues.get(JSON.stringify([robot, 'order', orderKey(same[0])]))
        if (match && (!match.event || (event.time ?? -1) > (match.event.time ?? -1))) match.event = event
        continue
      }
      const key = JSON.stringify([robot, 'event', event.id, event.instrumentId, event.clientOrderId])
      issues.set(key, { key, instance, event, time: event.time, problem: 'rejected', active: false, waitMs: null })
    }
  }
  const priority = { conflict: 0, cancel: 1, stalled: 2, rejected: 3, expired: 4 }
  return [...issues.values()].sort(
    (a, b) =>
      Number(b.active) - Number(a.active) || priority[a.problem] - priority[b.problem] || (b.time ?? 0) - (a.time ?? 0),
  )
}

// 子单口径只认完整订单集合里的显式关联。范围筛选可能隐藏母单，不能因此把子单改算成独立单。
export function childOutcomes(rows: readonly ExecutionRow[], shown: readonly ExecutionRow[]) {
  const parents = new Map(rows.flatMap((parent) => parent.children.map((order) => [order, parent] as const)))
  const groups = new Map<string, ExecutionRow[]>()
  const unknown: ExecutionRow[] = []
  for (const row of shown) {
    if (row.children.length) continue
    const parent = parents.get(row.order)
    if (!parent) {
      if (row.order.parentLedgerId || row.order.parentClientId) unknown.push(row)
      continue
    }
    if (parent.conflict || row.conflict) {
      unknown.push(row)
      continue
    }
    const siblings = groups.get(row.venue) ?? []
    siblings.push(row)
    groups.set(row.venue, siblings)
  }
  return {
    unknown,
    venues: [...groups].map(([venue, orders]) => {
      const results = { filled: 0, canceled: 0, expired: 0, rejected: 0, open: 0, other: 0 }
      for (const { order } of orders) {
        if (rejected(order)) results.rejected++
        else if (canceled(order)) results.canceled++
        else if (order.orderStatus === 'EXPIRED') results.expired++
        else if (order.orderStatus === 'FILLED') results.filled++
        else if (done(order)) results.other++
        else results.open++
      }
      const partialCanceled = orders.filter(
        (row) => canceled(row.order) && row.filled !== null && dec(row.filled).gt(0) && row.remaining !== '0',
      ).length
      return { venue, orders, partialCanceled, ...results }
    }),
  }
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
