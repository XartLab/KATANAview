import { describe, expect, it } from 'vitest'
import { POST } from './route'

const valid = {
  instrumentRef: { venue: 'BINANCE', symbol: 'BTC-USDT', assetClass: 'crypto-perpetual' },
  timeframe: '1D',
  asOf: '2025-01-03T12:00:00.000Z',
  categories: ['宏观'],
  directions: ['bullish', 'bearish', 'neutral'],
  horizons: ['T+1', 'T+3', 'T+5'],
  maxObservations: 32,
}

const rssEnv = {
  ALTERNATIVE_DATA_NEWS_PROVIDER: 'rss',
  NEWS_RSS_URL: 'https://rss.sina.com.cn/news/marquee/ddt.xml',
  NEWS_RSS_TOS_URL: 'https://example.invalid/terms',
  NEWS_RSS_TOS_ACCEPTED: '1',
  NEWS_RSS_INSTRUMENT_VENUE: 'BINANCE',
  NEWS_RSS_INSTRUMENT_SYMBOL: 'BTC-USDT',
  NEWS_RSS_INSTRUMENT_MATCH: 'BTC-USDT',
  NEWS_RSS_INSTRUMENT_ASSET_CLASS: 'crypto-perpetual',
}

const rssXml = `<rss><channel><item><guid>btc-1</guid><title>BTC-USDT rises on demand</title><description>Market update</description><pubDate>Fri, 03 Jan 2025 11:30:00 GMT</pubDate></item></channel></rss>`

describe('POST /api/alternative-data/slices', () => {
  it('returns a fixed-clock slice with provenance', async () => {
    const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify(valid) }))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json()
    expect(body.data.clock.asOf).toBe(valid.asOf)
    expect(body.data.provenance.sourceMode).toBe('FIXTURE PLAYBACK')
  })

  it('uses explicit OFFLINE mode without requesting an upstream provider', async () => {
    const previous = process.env.ALTERNATIVE_DATA_PROVIDER
    process.env.ALTERNATIVE_DATA_PROVIDER = 'OFFLINE'
    try {
      const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify(valid) }))
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.data.provenance.sourceMode).toBe('OFFLINE PROVIDER')
      expect(body.data.provenance.provider).toBe('offline provider')
    } finally {
      if (previous === undefined) delete process.env.ALTERNATIVE_DATA_PROVIDER
      else process.env.ALTERNATIVE_DATA_PROVIDER = previous
    }
  })

  it('maps mocked Binance OHLC to LIVE canonical candles with no news fallback', async () => {
    const previousMode = process.env.ALTERNATIVE_DATA_PROVIDER
    const previousFetch = globalThis.fetch
    process.env.ALTERNATIVE_DATA_PROVIDER = 'binance'
    globalThis.fetch = async () => new Response(JSON.stringify([
      [1735905300000, '100', '105', '99', '104', '12'],
      [1735905600000, '104', '106', '103', '105', '14'],
    ]), { status: 200, headers: { 'content-type': 'application/json' } })
    try {
      const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, categories: undefined, directions: undefined }) }))
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.data.provenance.sourceMode).toBe('LIVE')
      expect(body.data.provenance.observedAt).toBeTruthy()
      expect(body.data.provenance.sequence).toBe(1735905600)
      expect(body.data.provenance.cursor).toBe('binance-usds-m-futures:BTCUSDT:1735905600')
      expect(body.data.provenance.freshnessSec).toBeGreaterThanOrEqual(0)
      expect(body.data.candles).toEqual([
        { time: 1735905300, open: 100, high: 105, low: 99, close: 104, volume: 12 },
        { time: 1735905600, open: 104, high: 106, low: 103, close: 105, volume: 14 },
      ])
      expect(body.data.observations).toEqual([])
    } finally {
      globalThis.fetch = previousFetch
      if (previousMode === undefined) delete process.env.ALTERNATIVE_DATA_PROVIDER
      else process.env.ALTERNATIVE_DATA_PROVIDER = previousMode
    }
  })

  it('returns UNAVAILABLE when the configured Binance source fails', async () => {
    const previousMode = process.env.ALTERNATIVE_DATA_PROVIDER
    const previousFetch = globalThis.fetch
    process.env.ALTERNATIVE_DATA_PROVIDER = 'binance'
    globalThis.fetch = async () => new Response(JSON.stringify({ error: 'downstream' }), { status: 503 })
    try {
      const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify(valid) }))
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.data.provenance.sourceMode).toBe('UNAVAILABLE')
      expect(body.data.candles).toEqual([])
      expect(body.data.provenance.error).toEqual({ code: 'HTTP_ERROR', message: 'Binance kline request failed (HTTP 503)' })
      expect(body.data.quality.status).toBe('unavailable')
    } finally {
      globalThis.fetch = previousFetch
      if (previousMode === undefined) delete process.env.ALTERNATIVE_DATA_PROVIDER
      else process.env.ALTERNATIVE_DATA_PROVIDER = previousMode
    }
  })

  it('merges compliant configured RSS observations into the canonical slice', async () => {
    const previousMode = process.env.ALTERNATIVE_DATA_PROVIDER
    const previousEnv = Object.fromEntries(Object.keys(rssEnv).map((key) => [key, process.env[key]]))
    const previousFetch = globalThis.fetch
    process.env.ALTERNATIVE_DATA_PROVIDER = 'offline'
    Object.assign(process.env, rssEnv)
    try {
      const asOf = new Date(Date.now() + 600_000).toISOString()
      const eventTime = new Date(Date.now() - 60_000).toUTCString()
      const routeXml = rssXml.replace('Fri, 03 Jan 2025 11:30:00 GMT', eventTime)
      globalThis.fetch = async () => new Response(routeXml, { status: 200, headers: { 'content-type': 'application/rss+xml' } })
      const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, asOf, categories: undefined, directions: undefined }) }))
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.data.provenance.sourceMode).toBe('OFFLINE PROVIDER')
      expect(body.data.provenance.news).toMatchObject({ sourceMode: 'OFFLINE PROVIDER', provider: 'Sina Finance RSS', dataset: 'sinafinance.news.rss', cursor: 'btc-1', sequence: [1] })
      expect(body.data.observations).toHaveLength(1)
      expect(body.data.observations[0]).toMatchObject({ id: 'rss:btc-1', instrumentRef: valid.instrumentRef, cursor: 'btc-1', sequence: 1 })
    } finally {
      globalThis.fetch = previousFetch
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      if (previousMode === undefined) delete process.env.ALTERNATIVE_DATA_PROVIDER
      else process.env.ALTERNATIVE_DATA_PROVIDER = previousMode
    }
  })

  it('marks configured news failures unavailable without a LIVE claim', async () => {
    const previousMode = process.env.ALTERNATIVE_DATA_PROVIDER
    const previousEnv = Object.fromEntries(Object.keys(rssEnv).map((key) => [key, process.env[key]]))
    const previousFetch = globalThis.fetch
    process.env.ALTERNATIVE_DATA_PROVIDER = 'offline'
    Object.assign(process.env, rssEnv)
    globalThis.fetch = async () => new Response('downstream unavailable', { status: 503 })
    try {
      const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify(valid) }))
      const body = await response.json()
      expect(response.status).toBe(200)
      expect(body.data.provenance.sourceMode).toBe('UNAVAILABLE')
      expect(body.data.provenance.news).toMatchObject({ sourceMode: 'UNAVAILABLE', provider: 'Sina Finance RSS', cursor: 'Sina Finance RSS:unavailable', error: { message: 'RSS source returned HTTP 503' } })
      expect(body.data.quality.status).toBe('unavailable')
      expect(body.data.observations).toEqual([])
    } finally {
      globalThis.fetch = previousFetch
      for (const [key, value] of Object.entries(previousEnv)) {
        if (value === undefined) delete process.env[key]
        else process.env[key] = value
      }
      if (previousMode === undefined) delete process.env.ALTERNATIVE_DATA_PROVIDER
      else process.env.ALTERNATIVE_DATA_PROVIDER = previousMode
    }
  })


  it('rejects malformed, unsupported, and oversized plans', async () => {
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: '{' }))).status).toBe(400)
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, timeframe: '2H' }) }))).status).toBe(400)
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, maxObservations: 100000 }) }))).status).toBe(413)
  })
})
