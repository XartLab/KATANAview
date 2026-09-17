import { describe, expect, it } from 'vitest'
import { formatInstrument, InstrumentParseError, parseInstrument } from './instrument-id'
import type { MarketId } from './markets'

type TestOptions = { market?: MarketId }
type ExpectedInstrument = { code: string; venue: string; market: MarketId }

const parseCases: Array<readonly [string, ExpectedInstrument, TestOptions | undefined]> = [
  ['SSE:600519', { code: '600519', venue: 'SSE', market: 'cn-a' }, undefined],
  ['600519.SS', { code: '600519', venue: 'SSE', market: 'cn-a' }, undefined],
  ['600519.ss', { code: '600519', venue: 'SSE', market: 'cn-a' }, undefined],
  ['000001.SZ', { code: '000001', venue: 'SZSE', market: 'cn-a' }, { market: 'cn-a' }],
  ['430047.BJ', { code: '430047', venue: 'BSE', market: 'cn-a' }, undefined],
  ['NASDAQ:AAPL', { code: 'AAPL', venue: 'NASDAQ', market: 'us' }, undefined],
  ['binance:btcusdt', { code: 'BTCUSDT', venue: 'BINANCE', market: 'crypto' }, undefined],
  ['BTC-USDT', { code: 'BTCUSDT', venue: 'BINANCE', market: 'crypto' }, undefined],
  ['BTCUSDT', { code: 'BTCUSDT', venue: 'BINANCE', market: 'crypto' }, undefined],
  ['0700', { code: '0700', venue: 'HKEX', market: 'hk' }, { market: 'hk' }],
  ['SPY', { code: 'SPY', venue: 'NASDAQ', market: 'us' }, { market: 'us' }],
]

const rejectionCases: Array<readonly [string, TestOptions | undefined, string]> = [
  ['600519', undefined, 'missing-venue'],
  ['BTC', undefined, 'missing-venue'],
  ['AAPL', undefined, 'missing-venue'],
  ['AAPL', { market: 'cn-a' }, 'missing-venue'],
  ['SSE:600519', { market: 'us' }, 'market-mismatch'],
  ['NASDAQ:AAPL', { market: 'cn-a' }, 'market-mismatch'],
  ['NO_SUCH_VENUE:AAPL', undefined, 'unknown-venue'],
  ['SSE:not-a-share', undefined, 'unsupported-symbol'],
  ['SPY', { market: 'etf' }, 'missing-venue'],
]

describe('instrument identifiers', () => {
  it.each(parseCases)('parses %s', (text, expected, opts) => {
    expect(parseInstrument(text, opts)).toEqual(expected)
  })

  it.each([
    ['sse:600519', 'SSE:600519'],
    ['000001.SZ', 'SZSE:000001'],
    ['430047.BJ', 'BSE:430047'],
    ['NASDAQ:aapl', 'NASDAQ:AAPL'],
    ['btc-usdt', 'BINANCE:BTCUSDT'],
  ])('formats %s as the canonical id %s', (text, expected) => {
    const parsed = parseInstrument(text, text.includes('.') || text === 'btc-usdt' ? { market: text === 'btc-usdt' ? 'crypto' : 'cn-a' } : undefined)
    expect(formatInstrument(parsed)).toBe(expected)
    expect(formatInstrument(parseInstrument(formatInstrument(parsed)))).toBe(expected)
  })

  it.each(rejectionCases)('rejects %s with reason %s', (text, opts, reason) => {
    try {
      parseInstrument(text, opts)
      throw new Error('expected parseInstrument to throw')
    } catch (error) {
      expect(error).toBeInstanceOf(InstrumentParseError)
      expect((error as InstrumentParseError).reason).toBe(reason)
      expect((error as InstrumentParseError).input).toBe(text)
    }
  })
})
