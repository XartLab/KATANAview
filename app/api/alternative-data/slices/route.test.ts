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

describe('POST /api/alternative-data/slices', () => {
  it('returns a fixed-clock slice with provenance', async () => {
    const response = await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify(valid) }))
    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    const body = await response.json()
    expect(body.data.clock.asOf).toBe(valid.asOf)
    expect(body.data.provenance.sourceMode).toBe('FIXTURE PLAYBACK')
  })

  it('rejects malformed, unsupported, and oversized plans', async () => {
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: '{' }))).status).toBe(400)
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, timeframe: '2H' }) }))).status).toBe(400)
    expect((await POST(new Request('http://localhost/api/alternative-data/slices', { method: 'POST', body: JSON.stringify({ ...valid, maxObservations: 100000 }) }))).status).toBe(413)
  })
})
