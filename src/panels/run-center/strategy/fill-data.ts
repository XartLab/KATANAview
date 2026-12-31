// SPDX-License-Identifier: AGPL-3.0-only
import { venueOf } from './execution-monitor'
import { turnover, venueLabel } from './market-breakdown'
import { fillKey, instanceKey, orderKey } from './selection'
import type { PricedFill } from './execution-cost'
import type { StrategyInstance } from './types'

type Scope = Pick<StrategyInstance, 'engine' | 'catalogId' | 'catalogVersion' | 'account' | 'id' | 'orders'> & {
  fills: Parameters<typeof fillKey>[0][]
}

// 只投影当前实例、当前计价组中可回查的成交。订单和成交都带合约，跨场所的同号单不能相互选中。
export function fillData(instance: Scope, rows: readonly PricedFill[]) {
  const strategy = instanceKey(instance)
  const orders = new Map(instance.orders.map((order) => [orderKey(order), order]))
  const fills = new Map(instance.fills.map((fill) => [fillKey(fill), fill]))
  const amounts = rows
    .flatMap((r) => {
      const { fill } = r
      const board = fills.get(fill.key)
      const order = orders.get(fill.order)
      const venue = venueOf(fill.instrument)
      const amount = turnover([r])
      if (
        !venue ||
        !board ||
        !amount ||
        !Number.isFinite(amount.toNumber()) ||
        fill.time === null ||
        !Number.isFinite(fill.time)
      )
        return []
      const start = order?.submittedAt
      const matches =
        order &&
        order.orderSide === fill.side.toUpperCase() &&
        !(order.ledgerId && fill.ledgerOrderId && order.ledgerId !== fill.ledgerOrderId)
      const seconds = matches && start != null && start >= 0 && fill.time >= start ? (fill.time - start) / 1000 : null
      const link = {
        account: instance.account,
        strategy,
        venue,
        symbol: fill.instrument,
        order: fill.order,
        fill: fill.key,
        time: fill.time,
      }
      const label = board.clientOrderId + (fill.tradeId ? ' · ' + fill.tradeId : '')
      return [
        {
          id: fill.key,
          link,
          label,
          amount: amount.toNumber(),
          value: amount.toFormat(2),
          seconds,
          parent: board.clientOrderId,
        },
      ]
    })
    .sort((a, b) => a.link.time - b.link.time || a.id.localeCompare(b.id))
  const categories = [...new Set(amounts.map((x) => x.link.venue))].map((key) => ({ key, label: venueLabel(key, key) }))
  const seen = new Set<string>()
  const nodes: Array<{
    id: string
    label: string
    lane: number
    parentIds: string[]
    link?: (typeof amounts)[number]['link']
    value?: string
  }> = []
  for (const { id, link, label, value, parent } of amounts) {
    if (!seen.has(link.order)) {
      const child = orders.get(link.order)
      const family = child?.parentClientId
        ? orderKey({ instrumentId: child.instrumentId, clientOrderId: child.parentClientId })
        : null
      const root = family && family !== link.order ? orders.get(family) : undefined
      if (family && root && !seen.has(family)) {
        nodes.push({ id: family, label: root.clientOrderId, lane: 0, parentIds: [] })
        seen.add(family)
      }
      nodes.push({ id: link.order, label: parent, lane: root ? 1 : 0, parentIds: family && root ? [family] : [] })
      seen.add(link.order)
    }
    nodes.push({
      id,
      link,
      label,
      value,
      lane: categories.findIndex((c) => c.key === link.venue) + 1,
      parentIds: [link.order],
    })
  }
  const data = amounts.map(({ id, link, label, amount }) => ({
    id,
    link,
    label,
    category: link.venue,
    values: { amount },
  }))
  const points = amounts.map(({ id, link, label, amount }) => ({ id, link, label, value: amount }))
  const drivers = amounts.map(({ id, link, label, value, amount }, point) => ({
    id,
    link,
    label,
    value,
    amount,
    point,
  }))
  const handoffs = amounts.flatMap(({ id, link, label, seconds }) =>
    seconds == null
      ? []
      : [
          {
            id,
            link,
            from: 'submit',
            to: link.venue,
            note: label,
            seconds,
            value: Math.round(seconds * 1000),
            unit: 'ms',
          },
        ],
  )
  return { nodes, data, categories, points, drivers, handoffs, rows: amounts }
}
