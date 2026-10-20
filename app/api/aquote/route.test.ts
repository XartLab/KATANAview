import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from './route'

let fetchMock = vi.fn()

beforeEach(() => {
  process.env.KATANA_QUOTE_BRIDGE_URL = 'http://127.0.0.1:12525'
  fetchMock = vi.fn()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  delete process.env.KATANA_QUOTE_BRIDGE_URL
  vi.unstubAllGlobals()
})

describe('/api/aquote local quote bridge', () => {
  it('maps KATANAview symbols and quote fields from the local bridge contract', async () => {
    fetchMock.mockResolvedValue(Response.json({
      items: [
        {
          symbol: { code: '600519', market: 'SH' },
          name: '贵州茅台',
          price: 1320.01,
          last_close: 1324.97,
          open: 1321.01,
          high: 1335,
          low: 1316.14,
          vol: 2171156,
          amount: 2874968013,
          bid: [],
          ask: [],
        },
        {
          symbol: { code: '000001', market: 'SZ' },
          name: '平安银行',
          price: 11.41,
          prev_close: 11.65,
          open: 11.62,
          high: 11.68,
          low: 11.38,
          vol: 100205184,
          amount: 1152063268.96,
          bid: [],
          ask: [],
        },
      ],
    }))

    const response = await GET(
      new Request('http://localhost/api/aquote?symbols=600519.SS%2C000001.SZ'),
    )
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(new URL(String(fetchMock.mock.calls[0]?.[0])).searchParams.get('code')).toBe('600519.SH,000001.SZ')
    expect(body.source).toBe('local-quote-bridge')
    expect(body.quotes).toEqual([
      {
        symbol: '600519.SS',
        name: '贵州茅台',
        price: 1320.01,
        prevClose: 1324.97,
        open: 1321.01,
        high: 1335,
        low: 1316.14,
        volume: 2171156,
        amount: 2874968013,
        bids: [],
        asks: [],
        ts: '',
      },
      {
        symbol: '000001.SZ',
        name: '平安银行',
        price: 11.41,
        prevClose: 11.65,
        open: 11.62,
        high: 11.68,
        low: 11.38,
        volume: 100205184,
        amount: 1152063268.96,
        bids: [],
        asks: [],
        ts: '',
      },
    ])
  })

  it('fails closed instead of mixing another source when bridge coverage is incomplete', async () => {
    fetchMock.mockResolvedValue(Response.json({
      items: [{ symbol: { code: '600519', market: 'SH' }, price: 1320, last_close: 1325 }],
    }))

    const response = await GET(
      new Request('http://localhost/api/aquote?symbols=600519.SS%2C000001.SZ'),
    )
    const body = await response.json()

    expect(response.status).toBe(502)
    expect(body.quotes).toEqual([])
    expect(body.error).toBe('local quote bridge returned incomplete quotes')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})
