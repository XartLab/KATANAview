// SPDX-License-Identifier: AGPL-3.0-only
import { canon, parseDec, ZERO } from '@katanaview/ledger'
import { statsOf, type CostSection, type PricedFill } from './execution-cost'
import { uniqueFills } from './analysis'
import { rejected, type ExecutionRow } from './execution-monitor'
import { fillKey, orderKey } from './selection'
import type { BoardFill } from './types'

export type JourneyEvent = {
  id: string
  kind: 'order' | 'ack' | 'reject' | 'fill'
  row: ExecutionRow
  parentId: string | null
  lane: number
  time: number | null
  fill?: BoardFill
}

type TimedEvent = JourneyEvent & { time: number; seconds: number }
const timestamp = (at: number | null | undefined) => (at != null && Number.isSafeInteger(at) && at >= 0 ? at : null)

/** 已核实的父子关系只来自 executionRows。委托号不跨品种查，歧义记录不相互认领。 */
export function orderJourney(
  rows: readonly ExecutionRow[],
  current: ExecutionRow,
  fills: readonly BoardFill[],
  wholeFamily = false,
) {
  const byKey = new Map<string, ExecutionRow | null>()
  for (const row of rows) byKey.set(row.key, byKey.has(row.key) ? null : row)
  const target = byKey.get(current.key)
  if (!target || target.order.strategyId !== current.order.strategyId) return null
  const parents = new Map<ExecutionRow, ExecutionRow>()
  const children = new Map<ExecutionRow, ExecutionRow[]>()
  for (const row of rows) {
    if (
      byKey.get(row.key) !== row ||
      row.order.instrumentId !== current.order.instrumentId ||
      row.order.strategyId !== current.order.strategyId
    )
      continue
    for (const order of row.children) {
      const child = byKey.get(orderKey(order))
      if (
        !child ||
        child.order !== order ||
        order.instrumentId !== row.order.instrumentId ||
        order.strategyId !== row.order.strategyId ||
        order.orderSide !== row.order.orderSide ||
        order.reduceOnly !== row.order.reduceOnly
      )
        continue
      parents.set(child, row)
      const list = children.get(row) ?? []
      list.push(child)
      children.set(row, list)
    }
  }
  let root = target
  const seen = new Set<ExecutionRow>()
  while (parents.has(root)) {
    if (seen.has(root)) return null
    seen.add(root)
    root = parents.get(root)!
  }

  // 分支始终保留整棵树。默认复盘所选子树，也可从一笔子单回看整张母单。
  const family = [root]
  const lanes = new Map<ExecutionRow, number>([[root, 0]])
  const replay = new Set<ExecutionRow>([wholeFamily ? root : target])
  const events: JourneyEvent[] = []
  for (const row of family) {
    const order = row.order
    const id = row.key
    const lane = lanes.get(row)!
    const start = timestamp(order.submittedAt)
    events.push({ id, kind: 'order', row, lane, parentId: parents.get(row)?.key ?? null, time: start })
    const reject = rejected(order)
    const reply = timestamp(reject ? order.rejectedAt : order.ackAt)
    if (reject || reply !== null) {
      const kind = reject ? 'reject' : 'ack'
      events.push({ id: kind + id, kind, row, lane, parentId: id, time: reply })
    }
    for (const [i, child] of (children.get(row) ?? []).entries()) {
      if (lanes.has(child)) return null
      lanes.set(child, row === root ? 1 + (i % 2) : lane)
      if (replay.has(row)) replay.add(child)
      family.push(child)
    }
  }
  // 母单累计数量不是另一笔成交。只列已经核对到叶子委托的原始成交，重叠历史与推送保留一份。
  const verified = fills.filter((fill) => {
    const row = byKey.get(orderKey(fill))
    return (
      fill.tradeId &&
      row &&
      lanes.has(row) &&
      !row.children.length &&
      fill.strategyId === row.order.strategyId &&
      fill.orderSide === row.order.orderSide &&
      (!fill.venueOrderId || !row.order.venueOrderId || fill.venueOrderId === row.order.venueOrderId)
    )
  })
  for (const fill of uniqueFills(verified)) {
    const row = byKey.get(orderKey(fill))!
    events.push({
      id: fillKey(fill),
      kind: 'fill',
      row,
      fill,
      parentId: row.key,
      lane: lanes.get(row)!,
      time: timestamp(fill.tsEvent),
    })
  }
  // 无时间的委托和成交仍可在分支中定位；不拿最后刷新时间、改价时间或本机时钟代替回报。
  events.sort((a, b) => (a.time ?? -1) - (b.time ?? -1))
  const steps: TimedEvent[] = []
  let untimed = 0
  for (const event of events) {
    if (!replay.has(event.row)) continue
    const start = timestamp(event.row.order.submittedAt)
    if (event.time === null || (start !== null && event.time < start)) {
      untimed += 1
      continue
    }
    const last = steps.at(-1)?.time ?? event.time
    steps.push({ ...event, time: event.time, seconds: (event.time - last) / 1000 })
  }
  return { root, events: events.reverse(), steps, untimed }
}

/** 同毫秒的成交一起核算。只认经父子树核对的逐笔，不拿终态均价或母单累计量倒推。 */
export function journeyAt(steps: readonly TimedEvent[], until: number, sections: readonly CostSection[]) {
  const byFill = new Map<string, PricedFill | null>()
  for (const section of sections) {
    for (const price of section.rows) {
      const id = price.fill.key
      byFill.set(id, byFill.has(id) ? null : price)
    }
  }
  const groups = new Map<string, PricedFill[]>()
  let qty = ZERO
  let cash = ZERO
  let invalid = 0
  let unpriced = 0
  let count = 0
  let ledger = true
  for (const { time, fill, row, id } of steps) {
    if (time > until) break
    if (!fill) continue
    count += 1
    if (!fill.fromLedger) ledger = false
    const size = parseDec(fill.lastQty)
    const paid = parseDec(fill.lastPx)
    if (!size?.gt(0) || !paid?.gt(0)) {
      invalid += 1
      continue
    }
    qty = qty.plus(size)
    cash = cash.plus(size.times(paid))
    const price = byFill.get(id)
    if (
      !price ||
      price.fill.order !== row.key ||
      price.fill.instrument !== fill.instrumentId ||
      price.fill.time !== time ||
      price.fill.side.toUpperCase() !== fill.orderSide ||
      !size.eq(price.fill.qty) ||
      !paid.eq(price.fill.price)
    ) {
      unpriced += 1
      continue
    }
    const key = JSON.stringify([price.currency, price.basis])
    const rows = groups.get(key) ?? []
    rows.push(price)
    groups.set(key, rows)
  }
  return {
    count,
    invalid,
    unpriced,
    ledger: count > 0 && ledger,
    quantity: invalid ? null : canon(qty),
    average: invalid || qty.isZero() ? null : canon(cash.div(qty)),
    groups: [...groups.values()].map((rows) => ({
      currency: rows[0].currency,
      basis: rows[0].basis,
      stats: statsOf(rows),
      rows,
    })),
  }
}
