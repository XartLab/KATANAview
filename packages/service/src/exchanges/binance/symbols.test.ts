// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { decimalsOf, parseRef, refOf, toInstrument } from './symbols.ts'
import { futuresRest, spotRest } from '../../dev/binance-test-support.ts'

describe('币安品种', () => {
  it('ref 与交易所代码互转：现货 BTCUSDT.BINANCE，永续 BTCUSDT-PERP.BINANCE', () => {
    expect(refOf('spot', 'BTCUSDT')).toBe('BTCUSDT.BINANCE')
    expect(refOf('perp', 'BTCUSDT')).toBe('BTCUSDT-PERP.BINANCE')
    expect(parseRef('BTCUSDT.BINANCE')).toEqual({ product: 'spot', symbol: 'BTCUSDT' })
    expect(parseRef('BTCUSDT-PERP.BINANCE')).toEqual({ product: 'perp', symbol: 'BTCUSDT' })
  })

  it('不是币安的 ref、代码里有不该有的字符：认不得（拼进请求地址与流名之前先过这一关）', () => {
    for (const ref of [
      'BTCUSDT.SIM',
      'BTCUSDT',
      '@binance',
      'btcusdt.BINANCE',
      'BTC/USDT.BINANCE',
      'BTCUSDT&x=1.BINANCE',
      'A_B.BINANCE',
    ])
      expect(parseRef(ref)).toBeNull()
  })

  it('价格精度按最小价位算，不按交易所报的精度（跟 TradingView 一样）', () => {
    expect(decimalsOf('0.01000000')).toBe(2)
    expect(decimalsOf('1.00000000')).toBe(0)
    expect(decimalsOf('0.10')).toBe(1)
    expect(decimalsOf('0.00001000')).toBe(5)
  })

  it('现货样本换成品种：最小价位、数量步长、最小下单量来自 PRICE_FILTER 与 LOT_SIZE', () => {
    const raw = spotRest.spot_exchangeInfo_BTCUSDT.symbols[0]
    expect(toInstrument(raw, 'spot')).toEqual({
      ref: 'BTCUSDT.BINANCE',
      code: 'BTCUSDT',
      symbol: 'BTCUSDT',
      venue: 'BINANCE',
      category: 'crypto',
      product: 'spot',
      base: 'BTC',
      quote: 'USDT',
      precision: 2,
      tickSize: 0.01,
      qtyStep: 0.00001,
      minQty: 0.00001,
    })
  })

  it('永续样本换成品种：代码加 .P，价格精度跟最小价位（0.10 → 1 位，不是 pricePrecision 的 2 位）', () => {
    const raw = futuresRest.fut_exchangeInfo_BTCUSDT.symbols[0]
    expect(toInstrument(raw, 'perp')).toMatchObject({
      ref: 'BTCUSDT-PERP.BINANCE',
      code: 'BTCUSDT.P',
      symbol: 'BTCUSDT',
      product: 'perp',
      precision: 1,
      tickSize: 0.1,
      qtyStep: 0.001,
      minQty: 0.001,
    })
  })

  it('不收的：没在交易、交割合约、股票类永续、现货里不许现货交易的、缺最小价位的', () => {
    const spot = spotRest.spot_exchangeInfo_BTCUSDT.symbols[0]
    const perp = futuresRest.fut_exchangeInfo_BTCUSDT.symbols[0]
    expect(toInstrument({ ...spot, status: 'BREAK' }, 'spot')).toBeNull()
    expect(toInstrument({ ...spot, isSpotTradingAllowed: false }, 'spot')).toBeNull()
    expect(toInstrument({ ...spot, filters: [] }, 'spot')).toBeNull()
    expect(toInstrument({ ...perp, contractType: 'CURRENT_QUARTER' }, 'perp')).toBeNull()
    expect(toInstrument({ ...perp, underlyingType: 'EQUITY' }, 'perp')).toBeNull()
    expect(toInstrument({ ...spot, symbol: 'BTC/USDT' }, 'spot')).toBeNull()
  })
})
