// SPDX-License-Identifier: AGPL-3.0-only
import type { Ledger } from '@katanaview/ledger'
import { expect, it } from 'vite-plus/test'
import { readAccountOrders } from './account-order-history'

it('按账户读全部状态的委托与网关拒单，空账户不查全表', () => {
  const orders = [
    { accountId: 'a', state: 'filled' },
    { accountId: 'a', state: 'canceled' },
    { accountId: 'a', state: 'working' },
    { accountId: 'b', state: 'rejected' },
  ]
  const intents = [
    { accountId: 'a', id: 'i1', verdict: 'rejected' },
    { accountId: 'a', id: 'i2', verdict: 'allowed', by: 'strategy', strategyId: 's' },
    { accountId: 'b', id: 'i3', verdict: 'rejected' },
  ]
  const ledger: Pick<Ledger, 'queryAll'> = {
    queryAll: ({ kind, account, states }) => {
      expect(states).toBeUndefined()
      expect(account).toBeTruthy()
      return (kind === 'orders' ? orders : intents).filter((row) => row.accountId === account)
    },
  }
  const first = readAccountOrders(ledger, 'a')
  expect(first.orders).toEqual(orders.slice(0, 3))
  expect(first.rejected).toEqual([intents[0]])
  expect(first.intentStrategy.get('i2')).toBe('s')
  expect(readAccountOrders(ledger, 'b')).toMatchObject({ orders: [orders[3]], rejected: [intents[2]] })
  expect(readAccountOrders(ledger, '')).toMatchObject({ orders: [], rejected: [] })
})
