import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchTdxAllQuotes } from '@/lib/tdx-serve'
import { GET } from './route'

vi.mock('@/lib/tdx-serve', () => ({ fetchTdxAllQuotes: vi.fn() }))

const sampleQuote = {
  symbol: '600519.SS',
  name: '贵州茅台',
  market: 'SSE',
  price: 1700,
  prevClose: 1680,
  open: 1690,
  high: 1710,
  low: 1685,
  volume: 12345,
  universe: 'cn' as const,
}

describe('/api/amarket', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-09-01T02:00:00.000Z'))
    vi.mocked(fetchTdxAllQuotes).mockReset()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('exposes TDX source and status with real quote fields', async () => {
    vi.mocked(fetchTdxAllQuotes).mockResolvedValue([sampleQuote])

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(body).toMatchObject({
      quotes: [sampleQuote],
      count: 1,
      source: 'tdx',
      status: expect.stringMatching(/^(LIVE|STALE)$/),
      error: null,
    })
  })

  it('returns an explicit unavailable error instead of an empty fixture payload', async () => {
    vi.setSystemTime(new Date('2026-09-01T02:03:00.000Z'))
    vi.mocked(fetchTdxAllQuotes).mockRejectedValue(new Error('tdx serve unavailable'))

    const response = await GET()
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body).toMatchObject({
      quotes: [],
      count: 0,
      source: 'tdx',
      status: 'UNAVAILABLE',
      error: 'tdx serve unavailable',
    })
  })
})
