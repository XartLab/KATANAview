// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger, Trip } from '@katanaview/ledger'
import type { EngineView } from '@katanaview/market/wire/engine'
import { symbolRef } from '../../kit/engine-symbol'
import type { BoardFill, OrderRef, StrategyInstance } from './types'

export type Selection = {
  key: string | null
  symbol?: string
  order?: OrderRef
  fillId?: string
}

export const orderKey = (order: OrderRef) => JSON.stringify([symbolRef(order.instrumentId), order.clientOrderId])
export const fillKey = (fill: Pick<BoardFill, 'instrumentId' | 'clientOrderId' | 'tradeId'>) =>
  JSON.stringify([symbolRef(fill.instrumentId), fill.clientOrderId, fill.tradeId])

export const matchesOrder = (row: Partial<OrderRef>, order: OrderRef) =>
  !!row.instrumentId &&
  symbolRef(row.instrumentId) === symbolRef(order.instrumentId) &&
  row.clientOrderId === order.clientOrderId

export const engineKey = (view: EngineView) =>
  JSON.stringify([view.url, view.snapshot?.engine.node, view.snapshot?.engine.exec, view.snapshot?.engine.venue])

export const instanceKey = (
  row: Pick<StrategyInstance, 'engine' | 'account' | 'catalogId' | 'catalogVersion' | 'id'>,
) => JSON.stringify([row.engine, row.account, row.catalogId, row.catalogVersion, row.id])

export function selectionFor(rows: StrategyInstance[], selection: Selection) {
  const selected = (selection.key === null ? rows[0] : rows.find((row) => instanceKey(row) === selection.key)) ?? null
  const symbols = new Set(
    [
      ...(selected?.symbols ?? []),
      ...(selected?.positions ?? []).map((p) => p.instrumentId),
      ...(selected?.orders ?? []).map((o) => o.instrumentId),
      ...(selected?.fills ?? []).map((f) => f.instrumentId),
    ].map(symbolRef),
  )
  // 更新时原委托或品种可能暂时消失，保留筛选，不能回退到其他品种的同号单。
  const order =
    selected && selection.order ? { ...selection.order, instrumentId: symbolRef(selection.order.instrumentId) } : null
  const picked = selection.symbol && symbolRef(selection.symbol)
  const symbol = order
    ? symbols.has(order.instrumentId)
      ? order.instrumentId
      : null
    : ((picked && symbols.has(picked) ? picked : symbols.values().next().value) ?? null)
  const fill = order
    ? selected?.fills.find((row) => row.tradeId === selection.fillId && matchesOrder(row, order))
    : undefined
  return { selected, symbol, order, fill }
}

export function orderSelection(key: string, { instrumentId, clientOrderId }: OrderRef): Selection {
  return { key, order: { instrumentId, clientOrderId } }
}

export const fillSelection = (key: string, fill: BoardFill): Selection => ({
  ...orderSelection(key, fill),
  fillId: fill.tradeId,
})

// ADR 0027 的一笔交易可以跨好几张委托。用实例全部已核实的成交判断归属，
// 再用所选委托缩小范围。混入别的策略或缺一条成交时不拿整笔账户交易代替。
export function instanceTrips(
  ledger: Ledger | null,
  instance: StrategyInstance | null,
  symbol: string | null,
  order: OrderRef | null,
): Trip[] {
  return symbol ? matchingTrips(ledger, instance, symbolRef(symbol), order) : []
}

// 成本是整个实例的。定位一张订单时只缩小图表的范围，不改变成本占比的分母。
export function instanceCostTrips(ledger: Ledger | null, instance: StrategyInstance | null) {
  return matchingTrips(ledger, instance, undefined, null)
}

function matchingTrips(
  ledger: Ledger | null,
  instance: StrategyInstance | null,
  symbol: string | undefined,
  order: OrderRef | null,
): Trip[] {
  const account = instance?.ledgerAccountId
  if (!ledger || !account || !instance) return []
  const owned = new Map<string, string>()
  const visible = new Set<string>()
  for (const fill of instance.fills) {
    if (!fill.ledgerId || fill.strategyId !== instance.id || (symbol && symbolRef(fill.instrumentId) !== symbol))
      continue
    owned.set(fill.ledgerId, symbolRef(fill.instrumentId))
    if (!order || matchesOrder(fill, order)) visible.add(fill.ledgerId)
  }
  if (!visible.size) return []
  // 旧台账可能存了同一产品的原生编码。按账户取，再用完整场所和产品过滤。
  const trips = ledger.queryAll({ kind: 'trips', account }) as Trip[]
  return trips.filter(
    (trip) =>
      trip.accountId === account &&
      (!symbol || symbolRef(trip.instrument) === symbol) &&
      !trip.flags.includes('missingOpen') &&
      !trip.flags.includes('fromOpening') &&
      trip.fillIds.every((id) => owned.get(id) === symbolRef(trip.instrument)) &&
      trip.fillIds.some((id) => visible.has(id)),
  )
}

export function tripForFill(trips: readonly Trip[], fill: BoardFill | undefined) {
  const id = fill?.ledgerId
  if (!id || fill.tsEvent === null) return
  // 反手的一笔成交可能同时连着前后两段，不替用户选其中一段。
  const hits = trips.filter((trip) => trip.fillIds.includes(id))
  return hits.length === 1 ? hits[0].id : undefined
}
