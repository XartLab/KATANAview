// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { bitRef, bitVenueSnapshot, type BitSnapshot } from './ledger.ts'

it('BIT 账户快照保留未知数，不把现金当权益、持仓或累计成交量当成交', () => {
  const snapshot: BitSnapshot = {
    at: 1730000000000,
    cash: '17.05',
    available: null,
    positions: [{ symbol: 'AAPL.US', qty: '0.25' }],
    orders: [
      {
        id: '001',
        symbol: 'BRK.B.US',
        side: 'buy',
        type: null,
        state: 'partial',
        qty: '5',
        price: null,
        filledQty: '2',
        avgPrice: null,
      },
    ],
  }
  const venue = bitVenueSnapshot(snapshot)
  expect(venue).toMatchObject({ orders: [], fills: [], positions: [], balances: null, hedge: false, at: snapshot.at })
  expect(venue.bit).toEqual({
    ...snapshot,
    positions: [{ symbol: 'AAPL.BIT', qty: '0.25' }],
    orders: [{ ...snapshot.orders[0], symbol: 'BRK.B.BIT' }],
  })
  expect(snapshot.orders[0].symbol).toBe('BRK.B.US')
  expect(bitRef('AAPL.BIT')).toBe('AAPL.BIT')
  expect(bitRef('AAPL.XNAS')).toBe('AAPL.XNAS')
})
