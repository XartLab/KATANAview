// SPDX-License-Identifier: AGPL-3.0-only
import { parseDec, type OrderType, type Side } from '@katanaview/ledger'
import type { EngineOrder } from '@katanaview/market/wire/engine'
import type { InstanceFocus } from '../../kit/order/instance-focus'
import {
  orderLines,
  planFillMarkers,
  positionLine,
  type IdleTradeInput,
  type LineOrder,
  type PositionLook,
} from './trade-overlay'

type Instance = NonNullable<InstanceFocus['selected']>
type Options = Pick<IdleTradeInput, 'showFills' | 'labels' | 'qtyPlaces'> & {
  showPosition: boolean
  look?: PositionLook
}
const sideOf = (side: string): Side | null => (side === 'BUY' ? 'buy' : side === 'SELL' ? 'sell' : null)

// 与 packages/service/src/engines/engine-ledger.ts 的已确认活动委托一致。终态、未知状态和没有报价的市价单不画线。
const working = new Set(['ACCEPTED', 'TRIGGERED', 'PENDING_UPDATE', 'PENDING_CANCEL', 'PARTIALLY_FILLED'])
const types = new Map<string, OrderType>([
  ['LIMIT', 'limit'],
  ['STOP_MARKET', 'stop'],
  ['STOP_LIMIT', 'stop_limit'],
])

function orderOf(order: EngineOrder, instance: Instance, symbol: string): LineOrder[] {
  if (order.instrumentId !== symbol || order.strategyId !== instance.id || !working.has(order.orderStatus)) return []
  const side = sideOf(order.orderSide)
  const type = types.get(order.orderType)
  const qty = parseDec(order.quantity)
  const filled = parseDec(order.filledQty)
  if (!side || !type || !qty?.gt(0) || !filled?.gte(0) || filled.gte(qty)) return []
  return [
    {
      id: order.clientOrderId,
      accountId: JSON.stringify([instance.account, instance.id]),
      instrument: symbol,
      side,
      type,
      state: filled.isZero() ? 'working' : 'partial',
      qty: order.quantity,
      filledQty: order.filledQty,
      price: order.price,
      stopPrice: order.triggerPrice,
      avgPrice: order.avgPx,
      exchangeOrderId: null,
      comment: '',
    },
  ]
}

function instanceFills(instance: Instance, symbol: string) {
  return instance.fills.flatMap((fill) => {
    const side = sideOf(fill.orderSide)
    if (
      fill.instrumentId !== symbol ||
      fill.strategyId !== instance.id ||
      fill.tsEvent === null ||
      !side ||
      !parseDec(fill.lastQty)?.gt(0) ||
      !parseDec(fill.lastPx)?.gt(0)
    )
      return []
    return [
      {
        id: JSON.stringify([instance.account, instance.id, symbol, fill.clientOrderId, fill.tradeId]),
        accountId: instance.account,
        instrument: symbol,
        kind: 'fill' as const,
        side,
        price: fill.lastPx,
        qty: fill.lastQty,
        time: fill.tsEvent,
        // 复盘定位每笔回报，planFillMarkers 不按委托合并部分成交。
        orderId: null,
        clientOrderId: fill.clientOrderId,
      },
    ]
  })
}

export function instanceTraceIds(
  focus: InstanceFocus | null,
  symbol: string,
  matches: (fill: { id: string; time: number }) => boolean,
) {
  const instance = focus?.selected
  if (!instance || focus.symbol !== symbol) return []
  const orders = new Map(
    instance.orders
      .filter((row) => row.strategyId === instance.id && row.instrumentId === symbol)
      .map((row) => [row.clientOrderId, row.ledgerId]),
  )
  // 仅使用运行中心核实过账户和实例归属的台账编号。
  const ids = new Set<string>()
  for (const fill of instanceFills(instance, symbol)
    .filter(matches)
    .sort((a, b) => a.time - b.time)) {
    const id = orders.get(fill.clientOrderId)
    if (id) ids.add(id)
  }
  return [...ids]
}

export function instanceTradePlan(focus: InstanceFocus | null, symbol: string, options: Options) {
  const instance = focus?.selected
  if (!instance || focus.symbol !== symbol) return { lines: [], markers: [], trips: [] }
  const places = instance.rawQuantitySymbols?.includes(symbol) ? null : options.qtyPlaces
  const orders = instance.orders.flatMap((row) => orderOf(row, instance, symbol))
  const lines = orderLines(orders, symbol, undefined, places, false)
  if (options.showPosition) {
    for (const [index, row] of instance.positions.entries()) {
      if (
        row.instrumentId !== symbol ||
        row.strategyId !== instance.id ||
        (row.positionSide !== 'LONG' && row.positionSide !== 'SHORT')
      )
        continue
      const size = parseDec(row.quantity)
      if (!size?.gt(0)) continue
      const qty = row.positionSide === 'SHORT' ? size.negated().toFixed() : size.toFixed()
      const line = positionLine(
        { qty, avgPrice: row.avgPxOpen, pnl: null },
        {
          id: 'trade:ro:' + JSON.stringify([instance.account, instance.id, symbol, index]),
          editable: false,
          qtyPlaces: places,
          look: { ...options.look, clickable: false },
        },
      )
      if (line) lines.push(line)
    }
  }
  const markers = options.showFills
    ? planFillMarkers(instanceFills(instance, symbol), symbol, places, options.labels)
    : []
  const trips = options.showFills ? (focus.trips ?? []).filter((trip) => trip.instrument === symbol) : []
  return { lines, markers, trips }
}
