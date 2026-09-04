import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const noStore = { 'Cache-Control': 'no-store' }

describe('GET /api/binance-depth-snapshot', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
  })

  it('returns parsed Binance depth snapshot through own proxy', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(
      JSON.stringify({
        lastUpdateId: 12345,
        bids: [['100.0', '1.5'], ['99.0', '2.0']],
        asks: [['101.0', '0.8'], ['102.0', '1.2']],
        symbol: 'BTCUSDT',
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    ))

    const response = await GET(new Request('http://local/api/binance-depth-snapshot?symbol=BTC-USDT&limit=500'))
    const body = (await response.json()) as { data?: { bids: [string, string][]; asks: [string, string][]; lastUpdateId: number; symbol: string } }

    expect(response.headers.get('cache-control')).toBe(noStore['Cache-Control'])
    expect(response.status).toBe(200)
    expect(body).toMatchObject({
      data: {
        lastUpdateId: 12345,
        bids: [[100, 1.5], [99, 2]],
        asks: [[101, 0.8], [102, 1.2]],
      },
    })
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(1)
    const url = String(vi.mocked(fetch).mock.calls[0]![0])
    expect(url).toContain('/fapi/v1/depth')
    expect(url).toContain('symbol=BTCUSDT')
    expect(url).toContain('limit=500')
  })

  it('rejects missing symbol', async () => {
    const response = await GET(new Request('http://local/api/binance-depth-snapshot?limit=500'))
    const body = await response.json()
    expect(response.status).toBe(400)
    expect(body).toMatchObject({ error: 'symbol is required' })
  })

  it('rejects invalid limit', async () => {
    const response = await GET(new Request('http://local/api/binance-depth-snapshot?symbol=BTC-USDT&limit=0'))
    const body = await response.json()
    expect(response.status).toBe(400)
    expect(body.error).toMatch(/limit must be an integer/)
  })

  it('maps upstream failures to upstream unavailable', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('{}', { status: 500 }))
    const response = await GET(new Request('http://local/api/binance-depth-snapshot?symbol=BTC-USDT'))
    const body = await response.json()
    expect(response.status).toBe(502)
    expect(body).toMatchObject({ error: expect.stringContaining('snapshot request failed') })
  })

  it('rejects unsupported symbol', async () => {
    const response = await GET(new Request('http://local/api/binance-depth-snapshot?symbol=XXX-USDT'))
    const body = await response.json()
    expect(response.status).toBe(400)
    expect(body).toMatchObject({ error: 'symbol is required' })
  })
})
