// SPDX-License-Identifier: AGPL-3.0-only
import type { Order, Trade } from '@katanaview/ledger'
import type { Instrument } from '@katanaview/market/instruments'
import { describe, expect, it } from 'vite-plus/test'
import { sellableOf } from './book-sellable'

const at = (date: string, clock: string) => Date.parse(`${date}T${clock}:00+08:00`)
const NOW = at('2026-10-21', '10:00')

const MAOTAI: Instrument = {
  ref: '600519.XSHG',
  code: '600519',
  symbol: '600519',
  venue: 'XSHG',
  category: 'stocks',
  product: 'spot',
  base: '600519',
  quote: 'CNY',
  precision: 2,
  tickSize: 0.01,
  board: 'main',
}

const trade = (accountId: string, side: 'buy' | 'sell', qty: string, time: number, kind = 'fill') =>
  ({ accountId, instrument: MAOTAI.ref, kind, side, qty, time }) as Trade
const sellOrder = (accountId: string, qty: string, filledQty = '0') =>
  ({ id: 'sell', state: 'partial', accountId, instrument: MAOTAI.ref, side: 'sell', qty, filledQty }) as Order

describe('仓位簿的可卖分解（#461）', () => {
  const directory = new Map([[MAOTAI.ref, MAOTAI]])
  const fills = [
    trade('a', 'buy', '500', at('2026-10-20', '10:00')),
    trade('a', 'buy', '300', at('2026-10-21', '09:45')),
    trade('b', 'buy', '700', at('2026-10-16', '10:00'), 'opening'),
    trade('b', 'buy', '100', NOW),
  ]
  const sellable = sellableOf(fills, [sellOrder('a', '300', '100')], (ref) => directory.get(ref), NOW)

  it('按账户分开：A 今天买 300 被 T+1 锁住，挂卖剩 200 占用；B 期初 700 能卖、今天买的 100 锁住', () => {
    expect(sellable({ accountId: 'a', instrument: MAOTAI.ref, qty: '800' })).toEqual({
      held: '800',
      available: '500',
      t1Locked: '300',
      reserved: '200',
      sellable: '300',
    })
    expect(sellable({ accountId: 'b', instrument: MAOTAI.ref, qty: '800' })).toMatchObject({
      available: '700',
      t1Locked: '100',
      reserved: '0',
    })
  })

  it('周五买入，周一（下一个交易日）能卖', () => {
    const friday = [trade('a', 'buy', '400', at('2026-10-23', '10:00'))]
    const monday = sellableOf(friday, [], (ref) => directory.get(ref), at('2026-10-26', '09:31'))
    expect(monday({ accountId: 'a', instrument: MAOTAI.ref, qty: '400' })).toMatchObject({ sellable: '400' })
    const sameDay = sellableOf(friday, [], (ref) => directory.get(ref), at('2026-10-23', '14:00'))
    expect(sameDay({ accountId: 'a', instrument: MAOTAI.ref, qty: '400' })).toMatchObject({ t1Locked: '400' })
  })

  it('品种目录里没有的品种不猜，返回 null（可卖等于仓位）', () => {
    expect(sellable({ accountId: 'a', instrument: 'BTCUSDT.BINANCE', qty: '1' })).toBeNull()
  })
})
