import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

const mocks = vi.hoisted(() => ({
  fetchKlinesRange: vi.fn(),
}))

vi.mock('@/lib/historical-klines', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/historical-klines')>()
  return {
    ...actual,
    fetchKlinesRange: mocks.fetchKlinesRange,
  }
})

const SAMPLE_CANDLES = [
  { time: 1_700_000_000, open: 100, high: 102, low: 99, close: 101, volume: 120 },
  { time: 1_700_000_060, open: 101, high: 103, low: 100, close: 102, volume: 90 },
]

describe('/api/klines', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-01T02:00:00.000Z'))
    mocks.fetchKlinesRange.mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('proxies a valid range request to the upstream lib and returns LIVE candles', async () => {
    mocks.fetchKlinesRange.mockResolvedValue({
      status: 'LIVE',
      symbol: 'BTC-USDT',
      interval: '1m',
      candles: SAMPLE_CANDLES,
      fetchedAt: '2026-09-01T02:00:00.000Z',
      source: 'binance-usds-m-futures',
    })
    const url = new URL('http://local/api/klines?symbol=BTC-USDT&interval=1m&bars=300&endTime=1756684800000')
    const response = await GET(new Request(url))
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toMatchObject({
      status: 'LIVE',
      candles: SAMPLE_CANDLES,
      source: 'binance-usds-m-futures',
      cursor: 'binance-usds-m-futures:BTC-USDT:1700000060',
    })
    // bars=300 × 1m = 18,000,000 ms → startTime = endTime(URL) - 18,000,000；endTime 原样透传
    expect(mocks.fetchKlinesRange).toHaveBeenCalledWith({
      symbol: 'BTC-USDT',
      interval: '1m',
      startTime: 1_756_684_800_000 - 18_000_000,
      endTime: 1_756_684_800_000,
      limit: 1000,
    })
  })

  it('rejects a missing symbol', async () => {
    const response = await GET(new Request('http://local/api/klines?interval=1m'))
    expect(response.status).toBe(400)
    const body = await response.json()
    expect(body.error).toMatch(/symbol is required/)
  })

  it('rejects a non-whitelisted interval', async () => {
    const response = await GET(new Request('http://local/api/klines?symbol=BTC-USDT&interval=7d'))
    expect(response.status).toBe(400)
  })

  it('rejects bars outside [1, 1000]', async () => {
    const response = await GET(new Request('http://local/api/klines?symbol=BTC-USDT&interval=1m&bars=1001'))
    expect(response.status).toBe(400)
  })

  it('returns 502 UNAVAILABLE instead of fabricating candles on upstream failure', async () => {
    mocks.fetchKlinesRange.mockResolvedValue({
      status: 'UNAVAILABLE',
      symbol: 'BTC-USDT',
      interval: '1m',
      candles: [],
      fetchedAt: '2026-09-01T02:00:00.000Z',
      source: 'binance-usds-m-futures',
      error: 'network down',
    })
    const response = await GET(new Request('http://local/api/klines?symbol=BTC-USDT&interval=1m&bars=100'))
    expect(response.status).toBe(502)
    const body = await response.json()
    expect(body).toMatchObject({ status: 'UNAVAILABLE', error: 'network down', candles: [] })
  })
})
