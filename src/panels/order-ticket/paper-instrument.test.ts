// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Instrument } from '@katanaview/market/instruments'
import { paperMarketFor, ticketLot, ticketReadOnly } from './paper-instrument'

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
  it('沪深北的面板品种和回放品种均只读，不影响其他市场', () => {
    for (const ref of [stock.ref, '159915.XSHE', '920999.BJSE']) {
      expect(ticketReadOnly(ref)).toBe(true)
      expect(ticketReadOnly(null, ref)).toBe(true)
      expect(ticketReadOnly('BTCUSDT-PERP.BINANCE', ref)).toBe(true)
    }
    expect(ticketReadOnly(null)).toBe(false)
    // #3044：下单账户是 A 股模拟盘时，沪深北的股票能下单；回放里的 A 股照旧不行
    expect(ticketReadOnly('605990.XSHG', null, true)).toBe(false)
    expect(ticketReadOnly(null, '605990.XSHG', true)).toBe(true)
    expect(ticketReadOnly('AAPL.XNAS')).toBe(false)
    expect(ticketReadOnly('BTCUSDT-PERP.BINANCE', 'SIM1USDT-PERP.SIM')).toBe(false)
  })

  it('本机只给加密品种开模拟盘，不把沪深北证券、指数和美股当作币', () => {
    // #3044：沪深北的股票归 A 股模拟盘
    expect(paperMarketFor(stock)).toBe('ashare')
    expect(paperMarketFor({ category: 'stocks', venue: 'XSHE' })).toBe('ashare')
    expect(paperMarketFor({ category: 'stocks', venue: 'BJSE' })).toBe('ashare')
    expect(paperMarketFor({ category: 'crypto', venue: 'XSHG' })).toBeNull()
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
