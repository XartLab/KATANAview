import { describe, expect, it } from 'vitest'
import { mapQuoteToTvSymbol } from './symbol-map'

describe('mapQuoteToTvSymbol', () => {
  it('passes NASDAQ/NYSE symbols through unchanged with exchange prefix', () => {
    expect(mapQuoteToTvSymbol({ symbol: 'AAPL', market: 'NASDAQ' })).toEqual({ tvSymbol: 'NASDAQ:AAPL' })
    expect(mapQuoteToTvSymbol({ symbol: 'JPM', market: 'NYSE' })).toEqual({ tvSymbol: 'NYSE:JPM' })
  })

  it('strips the internal .HK/.SS/.SZ suffix for HKEX/SSE/SZSE', () => {
    expect(mapQuoteToTvSymbol({ symbol: '0700.HK', market: 'HKEX' })).toEqual({ tvSymbol: 'HKEX:0700' })
    expect(mapQuoteToTvSymbol({ symbol: '600519.SS', market: 'SSE' })).toEqual({ tvSymbol: 'SSE:600519' })
    expect(mapQuoteToTvSymbol({ symbol: '300750.SZ', market: 'SZSE' })).toEqual({ tvSymbol: 'SZSE:300750' })
  })

  it('maps USDT-quoted PERP symbols to an explicitly-assumed Binance spot pair', () => {
    const result = mapQuoteToTvSymbol({ symbol: 'BTC-USDT', market: 'PERP' })
    expect(result).toEqual({ tvSymbol: 'BINANCE:BTCUSDT', assumedVenue: true })
  })

  it('returns null for markets with no known TradingView exchange coverage (never guesses)', () => {
    expect(mapQuoteToTvSymbol({ symbol: '830799.BJ', market: 'BSE' })).toBeNull()
    expect(mapQuoteToTvSymbol({ symbol: 'XYZ', market: 'UNKNOWN' })).toBeNull()
  })

  it('returns null for non-USDT PERP pairs instead of guessing a venue', () => {
    expect(mapQuoteToTvSymbol({ symbol: 'BTC-USD', market: 'PERP' })).toBeNull()
  })
})
