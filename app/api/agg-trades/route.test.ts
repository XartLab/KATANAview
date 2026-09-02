import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const mocks = vi.hoisted(() => ({
  fetchAggTradesRange: vi.fn(),
}))

vi.mock('@/lib/historical-klines', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/historical-klines')>()
  return {
    ...actual,
    fetchAggTradesRange: mocks.fetchAggTradesRange,
  }
})

const SAMPLE_TRADES = [
  { id: 11, time: 1_700_000_000, price: 100.5, qty: 0.5, side: 'sell', firstTradeId: 1, lastTradeId: 1 },
  { id: 12, time: 1_700_000_001, price: 101, qty: 0.2, side: 'buy', firstTradeId: 2, lastTradeId: 2 },
]

describe('/api/agg-trades', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-01T02:00:00.000Z'))
    mocks.fetchAggTradesRange.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('proxies a range request and returns LIVE trades with cursor', async () => {
    mocks.fetchAggTradesRange.mockResolvedValue({
      status: 'LIVE',
      symbol: 'BTC-USDT',
      trades: SAMPLE_TRADES,
      fetchedAt: '2026-09-01T02:00:00.000Z',
      source: 'binance-usds-m-futures',
      truncated: false,
    })
    const url = new URL('http://local/api/agg-trades?symbol=BTC-USDT&startTime=1000&endTime=2000&limit=1000')
    const response = await GET(new Request(url))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toMatchObject({
      status: 'LIVE',
      trades: SAMPLE_TRADES,
      truncated: false,
      cursor: 'binance-usds-m-futures:BTC-USDT:12',
    })
    expect(mocks.fetchAggTradesRange).toHaveBeenCalledWith({
      symbol: 'BTC-USDT',
      startTime: 1000,
      endTime: 2000,
      limit: 1000,
    })
  })

  it('rejects a missing symbol', async () => {
    const response = await GET(new Request('http://local/api/agg-trades?startTime=1&endTime=2'))
    expect(response.status).toBe(400)
  })

  it('rejects inverted time range', async () => {
    const response = await GET(new Request('http://local/api/agg-trades?symbol=BTC-USDT&startTime=2000&endTime=1000'))
    expect(response.status).toBe(400)
  })

  it('rejects limit outside [1, 1000]', async () => {
    const response = await GET(new Request('http://local/api/agg-trades?symbol=BTC-USDT&startTime=1&endTime=2&limit=2000'))
    expect(response.status).toBe(400)
  })

  it('returns 502 UNAVAILABLE with truncated:false on upstream failure', async () => {
    mocks.fetchAggTradesRange.mockResolvedValue({
      status: 'UNAVAILABLE',
      symbol: 'BTC-USDT',
      trades: [],
      fetchedAt: '2026-09-01T02:00:00.000Z',
      source: 'binance-usds-m-futures',
      truncated: false,
      error: 'upstream down',
    })
    const response = await GET(new Request('http://local/api/agg-trades?symbol=BTC-USDT&startTime=1&endTime=2'))
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body).toMatchObject({ status: 'UNAVAILABLE', error: 'upstream down' })
  })
})
