import { describe, expect, it } from 'vitest'
import {
  createBinanceFuturesQuoteSource,
  createOkxQuoteSource,
  normalizeCryptoSymbol,
  parseBinanceTicker,
  toBinanceSymbol,
  type FetchLike,
} from './market-data-real-sources'
import { createMarketDataGateway } from './market-data-gateway'

const ticker = {
  symbol: 'BTCUSDT',
  lastPrice: '64000.10',
  priceChange: '-100.10',
  openPrice: '64100.20',
  highPrice: '65000.00',
  lowPrice: '63000.00',
  volume: '1234.5',
}

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  })
}

function fetchReturning(result: Response): FetchLike {
  return async () => result
}

describe('Binance USDS-M quote lane', () => {
  it('normalizes dashed UI symbols and compact Binance symbols', () => {
    expect(normalizeCryptoSymbol('BTC-USDT')).toBe('BTC-USDT')
    expect(normalizeCryptoSymbol('btcusdt')).toBe('BTC-USDT')
    expect(normalizeCryptoSymbol(' BTC / USDT ')).toBe('BTC-USDT')
    expect(toBinanceSymbol('BTC-USDT')).toBe('BTCUSDT')
    expect(toBinanceSymbol('BTCUSDT')).toBe('BTCUSDT')
    expect(toBinanceSymbol('AAPL')).toBeNull()
    expect(toBinanceSymbol('UNKNOWN-USDT')).toBeNull()
  })

  it('validates and maps the Binance 24h ticker payload', () => {
    const quote = parseBinanceTicker(ticker, 'BTCUSDT')
    expect(quote).toMatchObject({
      symbol: 'BTC-USDT',
      market: 'PERP',
      universe: 'crypto',
      price: 64000.1,
      prevClose: 64100.2,
      open: 64100.2,
      high: 65000,
      low: 63000,
      volume: 1234.5,
    })
    expect(() => parseBinanceTicker({ ...ticker, lastPrice: 'NaN' }, 'BTCUSDT')).toThrow()
    expect(() => parseBinanceTicker({ ...ticker, volume: '-1' }, 'BTCUSDT')).toThrow()
    expect(() => parseBinanceTicker({ ...ticker, symbol: 'ETHUSDT' }, 'BTCUSDT')).toThrow()
    expect(() => parseBinanceTicker({}, 'BTCUSDT')).toThrow()
  })

  it('returns LIVE with source and observation timestamp, without credentials', async () => {
    let requestedUrl = ''
    let requestedInit: RequestInit | undefined
    const source = createBinanceFuturesQuoteSource({
      now: () => 1700000000000,
      fetchImpl: async (input, init) => {
        requestedUrl = String(input)
        requestedInit = init
        return response(ticker)
      },
    })
    const result = await source.fetchQuote('BTC-USDT')
    expect(result).toMatchObject({ source: 'binance-usds-m-futures', status: 'LIVE', symbol: 'BTC-USDT', lastUpdated: 1700000000000 })
    expect(result.quote?.price).toBe(64000.1)
    expect(requestedUrl).toBe('https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=BTCUSDT')
    expect(requestedInit?.method).toBe('GET')
    expect(requestedInit?.headers).toEqual({ accept: 'application/json' })
    expect(requestedInit).not.toHaveProperty('apiKey')
    expect(requestedInit).not.toHaveProperty('Authorization')
  })

  it('distinguishes unsupported, empty, non-2xx, invalid payload, and network failures', async () => {
    const unsupported = await createBinanceFuturesQuoteSource({ fetchImpl: fetchReturning(response(ticker)) }).fetchQuote('AAPL')
    expect(unsupported.status).toBe('UNSUPPORTED')

    const empty = await createBinanceFuturesQuoteSource({ fetchImpl: fetchReturning(response(null)) }).fetchQuote('BTCUSDT')
    expect(empty.status).toBe('EMPTY')

    const httpError = await createBinanceFuturesQuoteSource({ fetchImpl: fetchReturning(response({ error: 'bad' }, 503)) }).fetchQuote('BTCUSDT')
    expect(httpError.status).toBe('ERROR')
    expect(httpError.error).toEqual({ code: 'HTTP_ERROR', message: 'Binance quote request failed (HTTP 503)' })

    const invalid = await createBinanceFuturesQuoteSource({ fetchImpl: fetchReturning(response({ ...ticker, lastPrice: 'Infinity' })) }).fetchQuote('BTCUSDT')
    expect(invalid.status).toBe('ERROR')
    expect(invalid.error?.message).toBe('Binance returned an invalid quote payload')

    const network = await createBinanceFuturesQuoteSource({ fetchImpl: async () => { throw new Error('secret endpoint details') } }).fetchQuote('BTCUSDT')
    expect(network.status).toBe('ERROR')
    expect(network.error).toEqual({ code: 'NETWORK_ERROR', message: 'Binance quote request failed' })
    expect(JSON.stringify(network)).not.toContain('secret endpoint details')
  })

  it('turns an aborted request into a sanitized timeout error', async () => {
    const timeout = createBinanceFuturesQuoteSource({
      timeoutMs: 1,
      fetchImpl: async (_input, init) => new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')))
      }),
    })

    const result = await timeout.fetchQuote('ETH-USDT')
    expect(result.status).toBe('ERROR')
    expect(result.error).toEqual({ code: 'TIMEOUT', message: 'Binance quote request timed out' })
  })
  it('uses the fixed public OKX endpoint without account credentials', async () => {
    let requestedUrl = ''
    let requestedHeaders: Headers | undefined
    const source = createOkxQuoteSource({
      fetchImpl: async (input, init) => {
        requestedUrl = String(input)
        requestedHeaders = new Headers(init?.headers)
        return response({ data: [{ instId: 'BTC-USDT-SWAP', last: '100', open24h: '99', high24h: '101', low24h: '98', vol24h: '2' }] })
      },
    })
    const result = await source.fetchQuote('BTC-USDT')
    expect(result.status).toBe('LIVE')
    expect(requestedUrl).toBe('https://www.okx.com/api/v5/market/ticker?instId=BTC-USDT-SWAP')
    expect(requestedHeaders?.get('OK-ACCESS-KEY')).toBeNull()
    expect(requestedHeaders?.get('OK-ACCESS-SIGN')).toBeNull()
  })

  it('does not depend on account credentials for the public Binance source', async () => {
    let requestedHeaders: Headers | undefined
    const source = createBinanceFuturesQuoteSource({
      fetchImpl: async (_input, init) => {
        requestedHeaders = new Headers(init?.headers)
        return response(ticker)
      },
    })
    const result = await source.fetchQuote('BTC-USDT')
    expect(result.status).toBe('LIVE')
    expect(requestedHeaders?.get('X-MBX-APIKEY')).toBeNull()
    expect(requestedHeaders?.get('OK-ACCESS-SIGN')).toBeNull()
  })

  

  it('redacts upstream errors from public source results', async () => {
    const source = createOkxQuoteSource({ fetchImpl: async () => { throw new Error('api-key=secret signature=hidden') } })
    const result = await source.fetchQuote('BTC-USDT')
    expect(result.status).toBe('ERROR')
    expect(JSON.stringify(result)).not.toContain('secret')
    expect(JSON.stringify(result)).not.toContain('hidden')
  })

  it('returns EMPTY before first fetch and STALE after an upstream error, never fixture data', async () => {
    let fail = false
    const gateway = createMarketDataGateway({
      now: () => 1700000000000,
      fetchImpl: async () => fail ? response({}, 502) : response(ticker),
    })
    expect(gateway.getQuote('BTC-USDT')).toMatchObject({ status: 'EMPTY', quote: null, lastUpdated: null })

    const live = await gateway.fetchQuote('BTCUSDT')
    expect(live.status).toBe('LIVE')
    fail = true
    const stale = await gateway.fetchQuote('BTC-USDT')
    expect(stale.status).toBe('STALE')
    expect(stale.quote).toEqual(live.quote)
    expect(stale.lastUpdated).toBe(live.lastUpdated)
    expect(stale.quote?.price).not.toBe(96491.2)

    gateway.clear()
    const error = await gateway.fetchQuote('BTC-USDT')
    expect(error.status).toBe('ERROR')
    expect(error.quote).toBeNull()
  })

  it('keeps ExecutionGateway outside the quote-only surface', () => {
    const gateway = createMarketDataGateway({ fetchImpl: fetchReturning(response(ticker)) })
    expect(gateway).not.toHaveProperty('submit')
    expect(gateway).not.toHaveProperty('unlock')
    expect(gateway).not.toHaveProperty('relock')
  })
})
