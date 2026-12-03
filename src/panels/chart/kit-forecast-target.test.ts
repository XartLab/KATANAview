// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { forecastTarget } from './kit-forecast-target'

describe('KiT chart target', () => {
  it('matches only supported OKX perpetuals and timeframes', () => {
    expect(forecastTarget('BTCUSDT-PERP.OKX', 'H4', 'time', false)).toEqual({ symbol: 'BTC-USDT-SWAP', scale: '4h' })
    expect(forecastTarget('ETHUSDT-PERP.OKX', 'M1', 'time', false)).toEqual({ symbol: 'ETH-USDT-SWAP', scale: '1m' })
    expect(forecastTarget('BTCUSDT-PERP.BINANCE', 'H4', 'time', false)).toBeNull()
    expect(forecastTarget('BTCUSDT.OKX', 'H4', 'time', false)).toBeNull()
    expect(forecastTarget('BTCUSDT-PERP.OKX', 'H2', 'time', false)).toBeNull()
    expect(forecastTarget('BTCUSDT-PERP.OKX', 'H4', 'range', false)).toBeNull()
    expect(forecastTarget('__proto__', 'H4', 'time', false)).toBeNull()
    expect(forecastTarget('BTCUSDT-PERP.OKX', 'H4', 'time', true)).toBeNull()
  })
})
