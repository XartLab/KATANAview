import { describe, expect, it } from 'vitest'
import { createBinanceKlineSource, parseBinanceKlines } from './alternative-data-market'
import type { FetchLike } from './market-data-real-sources'

const asOf = '2025-01-03T12:00:00.000Z'
const rows = [
  [1735905300000, '100', '105', '99', '104', '12'],
  [1735905600000, '104', '106', '103', '105', '14'],
]

function response(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function fetchReturning(body: unknown, status = 200): FetchLike {
  return async () => response(body, status)
}

describe('Binance futures kline source', () => {
  it('maps public kline rows to canonical ascending candles', () => {
    expect(parseBinanceKlines(rows, 'BTC-USDT')).toEqual([
      { time: 1735905300, open: 100, high: 105, low: 99, close: 104, volume: 12 },
      { time: 1735905600, open: 104, high: 106, low: 103, close: 105, volume: 14 },
    ])
    expect(() => parseBinanceKlines([rows[1], rows[0]], 'BTC-USDT')).toThrow(/ascending/i)
    expect(() => parseBinanceKlines([[1735905300000, '100', '105', '99', '104']], 'BTC-USDT')).toThrow(/row/i)
  })

  it('requests read-only public klines and carries observation metadata', async () => {
    let requestedUrl = ''
    let requestedInit: RequestInit | undefined
    const source = createBinanceKlineSource({
      now: () => Date.parse('2025-01-03T12:01:00.000Z'),
      fetchImpl: async (input, init) => {
        requestedUrl = String(input)
        requestedInit = init
        return response(rows)
      },
    })
    const result = await source.fetchCandles({ symbol: 'BTC-USDT', timeframe: '1D', asOf })
    expect(result).toMatchObject({ status: 'LIVE', provider: 'binance-usds-m-futures', dataset: 'futures-klines', sequence: 1735905600, cursor: 'binance-usds-m-futures:BTCUSDT:1735905600', asOf })
    expect(result.candles).toHaveLength(2)
    expect(requestedUrl).toContain('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=5m&limit=120&endTime=1735905600000')
    expect(requestedInit?.method).toBe('GET')
    expect(requestedInit?.headers).toEqual({ accept: 'application/json' })
    expect(requestedInit).not.toHaveProperty('apiKey')
    expect(requestedInit).not.toHaveProperty('Authorization')
  })

  it('returns unavailable on failure and stale cached data without fixture fallback', async () => {
    let fail = false
    const source = createBinanceKlineSource({
      now: () => Date.parse('2025-01-03T12:01:00.000Z'),
      fetchImpl: async () => fail ? response({ error: 'downstream' }, 503) : response(rows),
    })
    const live = await source.fetchCandles({ symbol: 'BTC-USDT', timeframe: '1D', asOf })
    expect(live.status).toBe('LIVE')
    fail = true
    const stale = await source.fetchCandles({ symbol: 'BTC-USDT', timeframe: '1D', asOf })
    expect(stale.status).toBe('STALE')
    expect(stale.candles).toEqual(live.candles)
    expect(JSON.stringify(stale)).not.toContain('fixture')

    const unavailable = await createBinanceKlineSource({ fetchImpl: fetchReturning({}, 502) }).fetchCandles({ symbol: 'BTC-USDT', timeframe: '1D', asOf })
    expect(unavailable.status).toBe('UNAVAILABLE')
    expect(unavailable.candles).toEqual([])
    expect(unavailable.error).toEqual({ code: 'HTTP_ERROR', message: 'Binance kline request failed (HTTP 502)' })
  })
})
