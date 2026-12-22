// SPDX-License-Identifier: AGPL-3.0-only
import type { VenueSnapshot } from '@katanaview/execution'
import type { BitSnapshot } from '@katanaview/ledger'
import { formatSymbolRef } from '@katanaview/market/catalog'

export type { BitFill, BitOrder, BitPosition, BitSnapshot } from '@katanaview/ledger'

/** 交易端只给 .US 时，保留 BIT 来源，不猜股票在哪家交易所挂牌。 */
export function bitRef(symbol: string): string {
  const name = symbol.trim().toUpperCase()
  if (/\.(BIT|XNAS|XNYS|ARCX|XASE|BATS)$/.test(name)) return name
  const ticker = name.replace(/\.US$/, '')
  if (!ticker) throw new Error('Invalid BIT symbol')
  return formatSymbolRef(ticker, 'BIT')
}

/** 委托只有累计成交量，持仓可能没有成本。原样送只读通道，禁止进入常规成交补齐。 */
export function bitVenueSnapshot(snapshot: BitSnapshot): VenueSnapshot {
  const withRef = <T extends { symbol: string }>(item: T) => ({ ...item, symbol: bitRef(item.symbol) })
  return {
    at: snapshot.at,
    bit: {
      ...snapshot,
      positions: snapshot.positions.map(withRef),
      orders: snapshot.orders.map(withRef),
      ...(snapshot.fills ? { fills: snapshot.fills.map(withRef) } : {}),
    },
    orders: [],
    positions: [],
    fills: [],
    balances: null,
    hedge: false,
  }
}
