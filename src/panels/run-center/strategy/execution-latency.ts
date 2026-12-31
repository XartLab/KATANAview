// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, ZERO } from '@katanaview/ledger'
import type { CostFill } from './execution-cost'
import { rejected, type ExecutionRow } from './execution-monitor'
import { byKey } from './market-breakdown'

export type LatencyEvent = 'ack' | 'first' | 'final' | 'reject'

function elapsed(start: number, end: number | null | undefined) {
  return end != null && Number.isFinite(end) && end >= start ? end - start : null
}

function latency(row: ExecutionRow, event: LatencyEvent, fills: readonly CostFill[]) {
  const { order, filled } = row
  const start = order.submittedAt
  if (start == null || !Number.isFinite(start) || start < 0 || filled === null) return null
  // 拒单要有明确的拒单事件；最新快照、改价和成交时间都不是确认回报。
  if (event === 'reject') return rejected(order) ? elapsed(start, order.rejectedAt) : null
  if (rejected(order)) return null
  if (event === 'ack') return elapsed(start, order.ackAt)
  if (!fills.length || (event === 'final' && order.orderStatus !== 'FILLED')) return null

  let first = Infinity
  let last = 0
  let quantity = ZERO
  const seen = new Set<string>()
  for (const fill of fills) {
    if (fill.instrument !== order.instrumentId || fill.side.toUpperCase() !== order.orderSide) continue
    if (fill.ledgerOrderId && order.ledgerId && fill.ledgerOrderId !== order.ledgerId) continue
    const ms = elapsed(start, fill.time)
    const qty = parseDec(fill.qty)
    if (ms === null || !qty?.gt(0) || seen.has(fill.key)) return null
    seen.add(fill.key)
    quantity = quantity.plus(qty)
    first = Math.min(first, ms)
    last = Math.max(last, ms)
  }
  // 截断的历史可能缺开头或结尾。先用成交回报核对累计数量，再取首尾。
  if (quantity.isZero() || !quantity.eq(filled)) return null
  return event === 'first' ? first : last
}

/** 按委托送出时刻排列同一母单的直接子单。缺送出时刻仍列出原记录，不能拿首笔成交时间代替。 */
export function childTimeline(rows: readonly ExecutionRow[], parent: ExecutionRow, fills: readonly CostFill[]) {
  const children = new Set(parent.children)
  const byOrder = new Map(byKey(fills, (fill) => fill.order))
  const submitted = (row: ExecutionRow) => {
    const start = row.order.submittedAt
    return start != null && Number.isSafeInteger(start) && start >= 0 ? start : null
  }
  const list = rows
    .filter((row) => children.has(row.order))
    .sort((a, b) => (submitted(a) ?? Infinity) - (submitted(b) ?? Infinity))
  return list.map((row, i) => {
    const at = submitted(row)
    const prev = i > 0 ? submitted(list[i - 1]) : null
    const trades = byOrder.get(row.key) ?? []
    const gap = at !== null && prev !== null ? at - prev : null
    const ack = latency(row, 'ack', trades),
      first = latency(row, 'first', trades)
    const interval = parent.order.twapIntervalMs
    return {
      row,
      at,
      gap,
      gapDelta: interval && gap !== null ? gap - interval : null,
      afterAck: ack !== null && first !== null && first >= ack ? first - ack : null,
      ack,
      first,
      final: latency(row, 'final', trades),
      reject: latency(row, 'reject', trades),
    }
  })
}

// 保留场所空组和原订单对象。分位图与逐单图共用同一条有效性判断，不用耗时反查订单。
export function latencyObservations(rows: readonly ExecutionRow[], fills: readonly CostFill[], event: LatencyEvent) {
  const trades = new Map(event === 'first' || event === 'final' ? byKey(fills, (f) => f.order) : [])
  return byKey(rows, (r) => r.venue).map(([id, orders]) => ({
    id,
    samples: orders.flatMap((row) => {
      const ms = latency(row, event, trades.get(row.key) ?? [])
      return ms === null ? [] : [{ row, ms }]
    }),
  }))
}

export function latencyDistribution(rows: readonly ExecutionRow[], fills: readonly CostFill[], event: LatencyEvent) {
  return latencyObservations(rows, fills, event).map(({ id, samples }) => ({
    id,
    samples: samples.map((entry) => entry.ms),
  }))
}
