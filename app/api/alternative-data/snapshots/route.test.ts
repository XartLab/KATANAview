import { describe, expect, it } from 'vitest'
import { GET, POST } from './route'
import { buildAlternativeDataSlice } from '@/lib/alternative-data-slice'

const slice = buildAlternativeDataSlice({
  instrumentRef: { venue: 'BINANCE', symbol: 'BTC-USDT', assetClass: 'crypto-perpetual' },
  timeframe: '1D',
  asOf: '2025-01-03T12:00:00.000Z',
  horizons: ['T+1', 'T+3', 'T+5'],
  maxObservations: 32,
})

describe('POST/GET /api/alternative-data/snapshots', () => {
  it('stores and restores an in-memory deterministic snapshot', async () => {
    const response = await POST(new Request('http://localhost/api/alternative-data/snapshots', { method: 'POST', body: JSON.stringify({ slice }) }))
    expect(response.status).toBe(201)
    const body = await response.json()
    expect(body.data.snapshotId).toMatch(/^alternative-data-/)
    const restored = await GET(new Request(`http://localhost/api/alternative-data/snapshots?id=${encodeURIComponent(body.data.snapshotId)}`))
    expect(restored.status).toBe(200)
    expect((await restored.json()).data.slice).toEqual(slice)
  })

  it('rejects missing, unknown, and malformed snapshot inputs', async () => {
    expect((await POST(new Request('http://localhost/api/alternative-data/snapshots', { method: 'POST', body: '{}' }))).status).toBe(400)
    expect((await GET(new Request('http://localhost/api/alternative-data/snapshots'))).status).toBe(400)
    expect((await GET(new Request('http://localhost/api/alternative-data/snapshots?id=unknown'))).status).toBe(404)
  })
})
