// SPDX-License-Identifier: AGPL-3.0-only
import { expect, it } from 'vite-plus/test'
import { createLedger, createMemoryPort, type Trip } from '@katanaview/ledger'
import { BTC_PERP, ETH_PERP, T0, trade } from '@katanaview/ledger/testing'
import { readJournalData } from './journal-data'

it('账户日志在过滤和下钻前就限定账户，独立日志仍可看全库', async () => {
  let next = 0
  const ledger = createLedger({
    open: () => Promise.resolve(createMemoryPort()),
    now: () => T0 + 24 * 3600_000,
    newId: () => String(++next),
  })
  await ledger.ready
  function seed(name: string, instrument: string) {
    const { id: account } = ledger.action({ type: 'account.create', name, currency: 'USDT' }, 'ui') as { id: string }
    const buy = trade(1, 'buy', '1', '100', { instrument })
    ledger.action({ type: 'trade.add', account, trades: [buy, trade(2, 'sell', '1', '110', { instrument })] }, 'ui')
    ledger.action(
      {
        type: 'order.add',
        account,
        orders: [{ instrument, side: 'buy', type: 'limit', qty: '1', price: '100', state: 'canceled', createdAt: T0 }],
      },
      'ui',
    )
    const [trip] = ledger.queryAll({ kind: 'trips', account }) as Trip[]
    ledger.action({ type: 'review.set', account, id: trip.id, patch: { note: name } }, 'ui')
    return account
  }
  for (const spec of [BTC_PERP, ETH_PERP]) ledger.action({ type: 'instrument.upsert', spec }, 'ui')
  const first = seed('甲', BTC_PERP.ref)
  const second = seed('乙', ETH_PERP.ref)
  ledger.action({ type: 'trade.add', account: second, trades: [trade(3, 'buy', '1', '100')] }, 'agent')
  const all = readJournalData(ledger)
  expect(all.pending).toHaveLength(1)
  const one = readJournalData(ledger, first)
  expect(one.pending).toEqual([])
  expect(one.accounts.map((a) => a.id)).toEqual([first])
  expect(one.instruments).toEqual([BTC_PERP.ref])
  expect(one.trades).toHaveLength(2)
  expect(one.reviews.map((review) => review.note)).toEqual(['甲'])
  for (const key of ['trips', 'reviews', 'rows', 'trades', 'orders'] as const) {
    expect(new Set(one[key].map((row) => row.accountId))).toEqual(new Set([first]))
    expect(new Set(all[key].map((row) => row.accountId))).toEqual(new Set([first, second]))
    expect(readJournalData(ledger, '')[key]).toEqual([])
  }
  expect(readJournalData(ledger, second).instruments).toEqual([ETH_PERP.ref])
})
