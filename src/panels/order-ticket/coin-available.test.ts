// SPDX-License-Identifier: AGPL-3.0-only
import type { Account } from '@katanaview/ledger'
import { expect, it } from 'vite-plus/test'
import { coinAvailable } from './coin-available'

it('可卖多少照交易所报的可用数；余额没到不写成 0', () => {
  const items = [{ ccy: 'ETH', total: '7', available: '5' }]
  const account = (balances: unknown) => ({ venue: { balances } }) as unknown as Account
  expect(coinAvailable(account({ items }), 'ETH')).toBe('5')
  expect(coinAvailable(account({ items }), 'BTC')).toBe('0')
  expect(coinAvailable(account(null), 'ETH')).toBeNull()
})
