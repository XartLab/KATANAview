// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger, Trip } from '@katanaview/ledger'
import type { EngineView } from '@katanaview/market/wire/engine'
import type { BoardFill, StrategyInstance } from './types'

export type Selection = {
  key: string | null
  symbol?: string
  orderId?: string
  fillId?: string
}

export const engineKey = (view: EngineView) =>
  JSON.stringify([view.url, view.snapshot?.engine.node, view.snapshot?.engine.exec, view.snapshot?.engine.venue])

export const instanceKey = (
  row: Pick<StrategyInstance, 'engine' | 'account' | 'catalogId' | 'catalogVersion' | 'id'>,
) => JSON.stringify([row.engine, row.account, row.catalogId, row.catalogVersion, row.id])

export function selectionFor(rows: StrategyInstance[], selection: Selection) {
  const selected = (selection.key === null ? rows[0] : rows.find((row) => instanceKey(row) === selection.key)) ?? null
  const symbols = new Set([
    ...(selected?.symbols ?? []),
    ...(selected?.positions ?? []).map((p) => p.instrumentId),
    ...(selected?.orders ?? []).map((o) => o.instrumentId),
    ...(selected?.fills ?? []).map((f) => f.instrumentId),
  ])
  const symbol =
    (selection.symbol && symbols.has(selection.symbol) ? selection.symbol : symbols.values().next().value) ?? null
  const order = selected?.orders.find((row) => row.clientOrderId === selection.orderId && row.instrumentId === symbol)
  const fill = selected?.fills.find(
    (row) => row.tradeId === selection.fillId && row.instrumentId === symbol && row.clientOrderId === selection.orderId,
  )
  return { selected, symbol, orderId: order?.clientOrderId ?? null, fillId: fill?.tradeId ?? null, fill }
}

export const fillSelection = (key: string, fill: BoardFill): Selection => ({
  key,
  symbol: fill.instrumentId,
  orderId: fill.clientOrderId,
  fillId: fill.tradeId,
})

// ADR 0027 的一笔交易可以跨好几张委托。用实例全部已核实的成交判断归属，
// 再用所选委托缩小范围。混入别的策略或缺一条成交时不拿整笔账户交易代替。
export function instanceTrips(
  ledger: Ledger | null,
  instance: StrategyInstance | null,
  symbol: string | null,
  orderId: string | null,
): Trip[] {
  const account = instance?.ledgerAccountId
  if (!ledger || !account || !instance || !symbol) return []
  const owned = new Set<string>()
  const visible = new Set<string>()
  for (const fill of instance.fills) {
    if (!fill.ledgerId || fill.strategyId !== instance.id || fill.instrumentId !== symbol) continue
    owned.add(fill.ledgerId)
    if (orderId === null || orderId === fill.clientOrderId) visible.add(fill.ledgerId)
  }
  if (!visible.size) return []
  const trips = ledger.queryAll({ kind: 'trips', account, instrument: symbol }) as Trip[]
  return trips.filter(
    (trip) =>
      trip.accountId === account &&
      trip.instrument === symbol &&
      !trip.flags.includes('missingOpen') &&
      !trip.flags.includes('fromOpening') &&
      trip.fillIds.every((id) => owned.has(id)) &&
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
