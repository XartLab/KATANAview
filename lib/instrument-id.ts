import { MARKETS, type MarketId, venueToMarket } from './markets'
import { normalizeCryptoSymbol } from './market-data-real-sources'
import { toSinaCode } from './sina-quote'

export type Instrument = {
  code: string
  venue: string
  market: MarketId
  marketType?: string
}

export class InstrumentParseError extends Error {
  readonly input: string
  readonly reason: string

  constructor(input: string, reason: string) {
    super(`Invalid instrument "${input}": ${reason}`)
    this.name = 'InstrumentParseError'
    this.input = input
    this.reason = reason
  }
}

type ParseOptions = { market?: MarketId }

type VenueCode = { venue: string; code: string }

function fail(input: string, reason: string): never {
  throw new InstrumentParseError(input, reason)
}

function canonicalAshare(code: string, input: string): VenueCode {
  const sinaCode = toSinaCode(code)
  if (!sinaCode) fail(input, 'unsupported-symbol')
  const prefix = sinaCode.slice(0, 2)
  const venue = prefix === 'sh' ? 'SSE' : prefix === 'sz' ? 'SZSE' : 'BSE'
  return { code: sinaCode.slice(2), venue }
}

function canonicalCrypto(code: string, input: string): string {
  const normalized = normalizeCryptoSymbol(code)
  if (!normalized) fail(input, 'unsupported-symbol')
  return normalized.replace('-', '')
}

function genericCode(code: string, input: string): string {
  const normalized = code.trim().toUpperCase()
  if (!/^[A-Z0-9][A-Z0-9._/-]*$/.test(normalized)) fail(input, 'unsupported-symbol')
  return normalized
}

function normalizeVenueCode(parsed: VenueCode, input: string, market: MarketId): Instrument {
  const registeredMarket = venueToMarket(parsed.venue)
  if (!registeredMarket) fail(input, 'unknown-venue')
  if (registeredMarket !== market) fail(input, 'market-mismatch')

  let code: string
  let venue = parsed.venue
  if (market === 'cn-a') {
    const canonical = canonicalAshare(parsed.code, input)
    if (canonical.venue !== parsed.venue) fail(input, 'venue-mismatch')
    code = canonical.code
    venue = canonical.venue
  } else if (market === 'crypto') {
    code = canonicalCrypto(parsed.code, input)
  } else {
    code = genericCode(parsed.code, input)
  }
  return { code, venue, market }
}

function parseBare(input: string, market: MarketId): Instrument {
  if (market === 'cn-a') {
    try {
      const canonical = canonicalAshare(input, input)
      return { code: canonical.code, venue: canonical.venue, market }
    } catch (error) {
      if (error instanceof InstrumentParseError && error.reason === 'unsupported-symbol') fail(input, 'missing-venue')
      throw error
    }
  }
  if (market === 'crypto') {
    return { code: canonicalCrypto(input, input), venue: 'BINANCE', market }
  }
  if (market === 'us') {
    return { code: genericCode(input, input), venue: 'NASDAQ', market }
  }
  const venues = MARKETS[market].venues
  if (venues.length === 1) {
    return { code: genericCode(input, input), venue: venues[0], market }
  }
  fail(input, 'missing-venue')
}

export function parseInstrument(text: string, opts: ParseOptions = {}): Instrument {
  const input = text.trim()
  const requestedMarket = opts.market
  if (requestedMarket && !Object.hasOwn(MARKETS, requestedMarket)) fail(input, 'unknown-market')

  const separator = input.indexOf(':')
  if (separator < 0) {
    const cryptoCode = /^[A-Z0-9]+-?USDT$/i.test(input) ? normalizeCryptoSymbol(input) : null
    if (cryptoCode) {
      if (requestedMarket && requestedMarket !== 'crypto') fail(input, 'market-mismatch')
      return { code: cryptoCode.replace('-', ''), venue: 'BINANCE', market: 'crypto' }
    }
    if (input.includes('.')) {
      const canonical = canonicalAshare(input, input)
      if (requestedMarket && requestedMarket !== 'cn-a') fail(input, 'market-mismatch')
      return { code: canonical.code, venue: canonical.venue, market: 'cn-a' }
    }
    if (!requestedMarket) fail(input, 'missing-venue')
    return parseBare(input, requestedMarket)
  }
  if (separator === 0 || separator === input.length - 1 || input.indexOf(':', separator + 1) >= 0) fail(input, 'invalid-format')

  const venue = input.slice(0, separator).trim().toUpperCase()
  const code = input.slice(separator + 1).trim()
  const market = venueToMarket(venue)
  if (!market) fail(input, 'unknown-venue')
  if (requestedMarket && requestedMarket !== market) fail(input, 'market-mismatch')
  return normalizeVenueCode({ venue, code }, input, market)
}

export function formatInstrument(instrument: Instrument): string {
  return `${instrument.venue.trim().toUpperCase()}:${instrument.code.trim().toUpperCase()}`
}
