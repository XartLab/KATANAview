// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/ledger'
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

const buy = (accountId: string, qty: string, time: number) =>
  ({ accountId, instrument: MAOTAI.ref, kind: 'fill', side: 'buy', qty, time }) as Trade

describe('仓位簿的可卖量（#461）', () => {
  const directory = new Map([[MAOTAI.ref, MAOTAI]])
  const sellable = sellableOf(
    [buy('a', '300', at('2026-10-21', '09:45')), buy('b', '100', NOW)],
    (ref) => directory.get(ref),
    NOW,
  )

  it('按账户分开扣今天买的：A 账户持 800 今天买 300，可卖 500', () => {
    expect(sellable({ accountId: 'a', instrument: MAOTAI.ref, qty: '800' })).toBe('500')
    expect(sellable({ accountId: 'b', instrument: MAOTAI.ref, qty: '800' })).toBe('700')
  })

  it('品种目录里没有的品种不猜，返回 null（可卖等于仓位）', () => {
    expect(sellable({ accountId: 'a', instrument: 'BTCUSDT.BINANCE', qty: '1' })).toBeNull()
  })
})
