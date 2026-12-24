// SPDX-License-Identifier: AGPL-3.0-only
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
