import { describe, expect, it } from 'vitest'
import { GET } from './route'

describe('GET /api/news-analysis', () => {
  it('returns complete analysis for a symbol', async () => {
    const response = await GET(new Request('http://localhost/api/news-analysis?symbol=BTC-USDT&timeframe=1D'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.symbol).toBe('BTC-USDT')
    expect(body.data.forecast).toBeDefined()
    expect(body.data.provenance.sourceMode).toBe('FIXTURE PLAYBACK')
  })
  it('supports 1Y and returns bounded markers and probability', async () => {
    const response = await GET(new Request('http://localhost/api/news-analysis?symbol=BTC-USDT&timeframe=1Y'))
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.data.timeframe).toBe('1Y')
    expect(body.data.events.every((event: { candleIndex: number }) => event.candleIndex >= 0 && event.candleIndex < 156)).toBe(true)
    expect(body.data.forecast.probability).toBeGreaterThanOrEqual(0)
    expect(body.data.forecast.probability).toBeLessThanOrEqual(1)
  })


  it('rejects missing symbol and invalid timeframe', async () => {
    expect((await GET(new Request('http://localhost/api/news-analysis'))).status).toBe(400)
    expect((await GET(new Request('http://localhost/api/news-analysis?symbol=BTC-USDT&timeframe=2H'))).status).toBe(400)
  })
})
