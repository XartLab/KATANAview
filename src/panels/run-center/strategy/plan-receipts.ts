// SPDX-License-Identifier: AGPL-3.0-only
import type { planAudit } from './plan-audit'
import type { BoardFill, BoardOrder } from './types'

type Audit = Extract<ReturnType<typeof planAudit>, { invalid: false }>
type Gap = 'missing' | 'unconfirmed' | 'conflict'

// 计划进度按客户单号核量。场所受理链还必须在子单和成交中找到同一受理号，不能用其中一张补另一张。
export function planReceipts(parent: BoardOrder, audit: Audit) {
  const linked: { child: BoardOrder; fill: BoardFill }[] = []
  const gaps: { fill: BoardFill; reason: Gap }[] = []
  const venues = new Map<string, number>()
  for (const { child } of audit.items) {
    const id = child?.order.venueOrderId
    if (id) venues.set(id, (venues.get(id) ?? 0) + 1)
  }
  for (const { child, events } of audit.items) {
    const order = child?.order
    for (const { fill, conflict, duplicate } of events) {
      if (duplicate) continue
      const id = fill.venueOrderId
      if (
        !id?.trim() ||
        !fill.tradeId.trim() ||
        !order?.venueOrderId?.trim() ||
        !order.parentClientId?.trim() ||
        !order.clientOrderId.trim()
      ) {
        gaps.push({ fill, reason: 'missing' })
      } else if (
        conflict ||
        child?.conflict ||
        venues.get(id) !== 1 ||
        order.venueOrderId !== id ||
        order.parentClientId !== parent.clientOrderId ||
        order.clientOrderId !== fill.clientOrderId ||
        order.planId !== audit.plan.id ||
        order.planVersion !== fill.planVersion
      ) {
        gaps.push({ fill, reason: 'conflict' })
      } else if (
        order.planVersion == null ||
        order.ackAt == null ||
        order.submittedAt == null ||
        fill.tsEvent == null ||
        fill.receivedAt == null ||
        order.ackAt < order.submittedAt ||
        order.ackAt > fill.tsEvent ||
        fill.tsEvent > fill.receivedAt ||
        fill.receivedAt > audit.cutoff
      ) {
        gaps.push({ fill, reason: 'unconfirmed' })
      } else {
        linked.push({ child: order, fill })
      }
    }
  }
  return { linked, gaps }
}
