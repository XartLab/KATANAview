import { describe, expect, it } from 'vitest'
import { MARKETS, marketOf, venueToMarket, type MarketId } from './markets'

describe('market registry', () => {
  it('keeps venues unique across markets', () => {
    const venues = Object.values(MARKETS).flatMap((market) => market.venues.map((venue) => venue.toUpperCase()))
    expect(new Set(venues).size).toBe(venues.length)
  })

  it.each([
    ['SSE', 'cn-a'],
    ['szse', 'cn-a'],
    ['BSE', 'cn-a'],
    ['hkex', 'hk'],
    ['binance', 'crypto'],
    ['NASDAQ', 'us'],
    ['nyse', 'us'],
    ['AMEX', 'us'],
  ] as const)('maps venue %s to %s case-insensitively', (venue, market) => {
    expect(venueToMarket(venue)).toBe(market)
    expect(marketOf({ venue })).toBe(market)
  })

  it('declares A-share and crypto defaults', () => {
    expect(MARKETS['cn-a'].defaultInstrument).toBe('SSE:600519')
    expect(MARKETS.crypto.defaultInstrument).toBe('BINANCE:BTCUSDT')
    expect(MARKETS['cn-a'].feed).toEqual({ live: 'kd-feed', fixture: true })
    expect(MARKETS.crypto.feed).toEqual({ live: 'binance-depth', fixture: true })
  })

  it('keeps unsupported live feeds as fixture-free placeholders', () => {
    const expected: Record<MarketId, string | null> = {
      'cn-a': 'kd-feed',
      hk: null,
      crypto: 'binance-depth',
      us: null,
      etf: null,
      forex: null,
      commodity: null,
      us_futures: null,
    }
    expect(Object.fromEntries(Object.entries(MARKETS).map(([id, spec]) => [id, spec.feed.live]))).toEqual(expected)
    expect(MARKETS.hk.feed.fixture).toBe(false)
    expect(MARKETS.us.feed.fixture).toBe(false)
  })
})
