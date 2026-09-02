import { describe, expect, it } from 'vitest'
import {
  applyBinanceDepthDelta,
  createBinanceDepthBook,
  isConsecutiveBinanceDepthDelta,
  isInitialBinanceDepthDelta,
  materializeBinanceDepthBook,
  parseBinanceDepthEvent,
  parseBinanceDepthSnapshot,
  snapshotFromBinanceDepthBook,
  BINANCE_DEPTH_REST_LIMIT,
} from './binance-depth'

describe('binance-depth parser', () => {
  it('parses full-depth diff event payload and enforces pu / u ordering', () => {
    const event = parseBinanceDepthEvent({
      s: 'BTCUSDT',
      E: 1_700_000_000_000,
      U: 100,
      u: 110,
      pu: 99,
      b: [['100', '1.5'], ['101', '0']],
      a: [['102', '2'], ['103', '3']],
    }, 'BTCUSDT')
    expect(event).toMatchObject({
      symbol: 'BTCUSDT',
      firstUpdateId: 100,
      lastUpdateId: 110,
      previousUpdateId: 99,
      eventTime: 1_700_000_000_000,
      bids: [[100, 1.5], [101, 0]],
      asks: [[102, 2], [103, 3]],
    })
  })

  it('accepts any symbol when expected symbol is omitted', () => {
    expect(() => parseBinanceDepthEvent({ s: 'ETHUSDT', u: 2, pu: 1, b: [['1', '2']], a: [['2', '3']], U: 1 })).not.toThrow()
    expect(() => parseBinanceDepthEvent({ s: 'ETHUSDT', u: 2, pu: 1, b: [['1', '2']], a: [['2', '3']], U: 1 }, 'BTC-USDT')).toThrow(/symbol mismatch/)
    expect(() => parseBinanceDepthEvent({ s: 'ETHUSDT', u: 2, pu: 1, b: [['1', '2']], a: [['2', '3']], U: 1 }, 'ETH-USDT')).not.toThrow()
  })

  it('parses snapshot and rejects zero-size levels by default', () => {
    expect(() => parseBinanceDepthSnapshot({
      lastUpdateId: 10,
      bids: [['1', '0']],
      asks: [['2', '3']],
      symbol: 'BTCUSDT',
    }, 'BTC-USDT')).toThrow(/invalid value/)

    const snapshot = parseBinanceDepthSnapshot({
      lastUpdateId: 10,
      bids: [['1', '1']],
      asks: [['3', '3'], ['4', '2']],
      symbol: 'BTCUSDT',
    }, 'BTCUSDT')
    expect(snapshot.bids).toEqual([[1, 1]])
    expect(snapshot.asks).toEqual([[3, 3], [4, 2]])
  })

  it('materializes book snapshots and preserves depth limits', () => {
    const book = createBinanceDepthBook({
      lastUpdateId: 20,
      symbol: 'BTCUSDT',
      bids: [[100, 1], [101, 2], [99, 3]],
      asks: [[102, 4], [103, 5], [104, 6]],
    })
    const materialized = materializeBinanceDepthBook(book, 2)
    expect(materialized).toMatchObject({
      bids: [[101, 2], [100, 1]],
      asks: [[102, 4], [103, 5]],
    })
    const summary = snapshotFromBinanceDepthBook(book, BINANCE_DEPTH_REST_LIMIT, 1_700_000_000_123)
    expect(summary.timestamp).toBe(1_700_000_000_123)
    expect(summary.provenance).toBe('Binance USDS-M Futures')
  })

  it('supports continuity checks for first-event and consecutive updates', () => {
    const deltaA = parseBinanceDepthEvent({
      s: 'BTCUSDT',
      U: 100,
      pu: 90,
      u: 120,
      b: [['100', '1']],
      a: [['101', '2']],
    }, 'BTCUSDT')
    const deltaB = parseBinanceDepthEvent({
      s: 'BTCUSDT',
      U: 121,
      pu: 120,
      u: 130,
      b: [['99', '3']],
      a: [['102', '4']],
    }, 'BTCUSDT')
    const deltaC = parseBinanceDepthEvent({
      s: 'BTCUSDT',
      U: 131,
      pu: 129,
      u: 140,
      b: [['98', '1']],
      a: [['103', '1']],
    }, 'BTCUSDT')

    const parsed = parseBinanceDepthSnapshot({
      symbol: 'BTCUSDT',
      lastUpdateId: 110,
      bids: [['100', '1']],
      asks: [['101', '1']],
    })

    expect(isInitialBinanceDepthDelta(deltaA, parsed.lastUpdateId)).toBe(true)
    expect(isInitialBinanceDepthDelta(deltaB, parsed.lastUpdateId)).toBe(false)

    const book = createBinanceDepthBook(parsed)
    applyBinanceDepthDelta(book, deltaA)
    expect(isConsecutiveBinanceDepthDelta(deltaB, book.lastUpdateId)).toBe(true)
    applyBinanceDepthDelta(book, deltaB)
    expect(isConsecutiveBinanceDepthDelta(deltaC, book.lastUpdateId)).toBe(false)
  })
})
