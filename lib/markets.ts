export type MarketId = 'cn-a' | 'hk' | 'crypto' | 'us' | 'etf' | 'forex' | 'commodity' | 'us_futures'

export type MarketSpec = {
  id: MarketId
  label: string
  venues: readonly string[]
  session: Record<string, unknown>
  tick: Record<string, unknown>
  feed: {
    live: string | null
    fixture: boolean
  }
  defaultInstrument: string | null
}

export const MARKETS: Record<MarketId, MarketSpec> = {
  'cn-a': {
    id: 'cn-a',
    label: 'China A-shares',
    venues: ['SSE', 'SZSE', 'BSE'],
    session: {},
    tick: {},
    feed: { live: 'kd-feed', fixture: true },
    defaultInstrument: 'SSE:600519',
  },
  hk: {
    id: 'hk',
    label: 'Hong Kong',
    venues: ['HKEX'],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
  crypto: {
    id: 'crypto',
    label: 'Crypto',
    venues: ['BINANCE'],
    session: {},
    tick: {},
    feed: { live: 'binance-depth', fixture: true },
    defaultInstrument: 'BINANCE:BTCUSDT',
  },
  us: {
    id: 'us',
    label: 'US Equities',
    venues: ['NASDAQ', 'NYSE', 'AMEX'],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
  etf: {
    id: 'etf',
    label: 'ETF',
    venues: [],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
  forex: {
    id: 'forex',
    label: 'Forex',
    venues: [],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
  commodity: {
    id: 'commodity',
    label: 'Commodity',
    venues: [],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
  us_futures: {
    id: 'us_futures',
    label: 'US Futures',
    venues: [],
    session: {},
    tick: {},
    feed: { live: null, fixture: false },
    defaultInstrument: null,
  },
}

const VENUE_MARKETS: Record<string, MarketId> = Object.fromEntries(
  (Object.values(MARKETS) as MarketSpec[]).flatMap((market) => market.venues.map((venue) => [venue.toUpperCase(), market.id])),
) as Record<string, MarketId>

export function venueToMarket(venue: string): MarketId | undefined {
  return VENUE_MARKETS[venue.trim().toUpperCase()]
}

export function marketOf(instrument: { venue: string }): MarketId | undefined {
  return venueToMarket(instrument.venue)
}
