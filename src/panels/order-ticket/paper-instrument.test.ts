// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from '@katanaview/market/instruments'
import { paperMarketFor, ticketLot } from './paper-instrument'

const stock: Instrument = {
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
const time = Date.UTC(2026, 11, 22)
describe('票据按市场选模拟账户与申报单位', () => {
  it('A 股和 ETF 进证券账户，不把指数和美股塞进币账户', () => {
    expect(paperMarketFor(stock)).toBe('ashare')
    expect(paperMarketFor({ category: 'stocks', venue: 'XSHE' })).toBe('ashare')
    expect(paperMarketFor({ category: 'indices', venue: 'XSHG' })).toBeNull()
    expect(paperMarketFor({ category: 'stocks', venue: 'XNAS' })).toBeNull()
    expect(paperMarketFor({ category: 'crypto', venue: 'OKX' })).toBe('crypto')
  })
  it('使用当前板块交易规则，数据源指定的最小量与步长优先', () => {
    expect(ticketLot(stock, time)).toEqual({ minQty: '100', qtyStep: '100' })
    expect(ticketLot({ ...stock, board: 'star' }, time)).toEqual({ minQty: '200', qtyStep: '1' })
    expect(ticketLot({ ...stock, minQty: 200, qtyStep: 20 }, time)).toEqual({ minQty: '200', qtyStep: '20' })
  })
})
