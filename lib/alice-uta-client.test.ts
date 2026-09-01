import { describe, expect, it, vi } from 'vitest'
import { createAccountResourceHandler } from '@/app/api/account/[accountId]/route'
import { createAliceUTAClient } from './alice-uta-client'

const observedAt = () => new Date('2026-09-01T00:00:00.000Z')

function fetchResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), { status, headers: { 'content-type': 'application/json' } })
}

describe('Alice UTA read-only adapter', () => {
  it('uses the real UTA read routes and maps responses to canonical models', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body?: string }> = []
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), method: init?.method ?? 'GET', headers: new Headers(init?.headers), body: typeof init?.body === 'string' ? init.body : undefined })
      const path = new URL(String(input)).pathname
      if (path.endsWith('/uta')) return fetchResponse({ utas: [{ id: 'binance-usds-m', label: 'Binance USDⓈ-M', health: { status: 'healthy' } }] })
      if (path.endsWith('/account')) return fetchResponse({ baseCurrency: 'USDT', netLiquidation: '1000' })
      if (path.endsWith('/positions')) return fetchResponse({ positions: [{ symbol: 'BTCUSDT', quantity: '1' }] })
      if (path.endsWith('/orders')) return fetchResponse({ orders: [{ orderId: '7' }] })
      if (path.endsWith('/trade-history')) return fetchResponse({ trades: [{ orderId: '7', price: '100' }] })
      if (path.includes('/quote/')) return fetchResponse({ last: '100' })
      if (path.endsWith('/historical')) return fetchResponse({ bars: [{ timestamp: '2026-09-01T00:00:00.000Z', close: '100' }] })
      if (path.endsWith('/__uta/health')) return fetchResponse({ ok: true, utas: 1 })
      return fetchResponse({}, 404)
    })
    const client = createAliceUTAClient({ baseUrl: 'http://127.0.0.1:47333', fetchImpl, now: observedAt })

    await expect(client.listAccounts()).resolves.toMatchObject({ status: 'LIVE', data: [{ id: 'binance-usds-m' }] })
    await expect(client.getAccount('binance-usds-m')).resolves.toMatchObject({ status: 'LIVE', data: { accountId: 'binance-usds-m', account: { netLiquidation: '1000' } } })
    await expect(client.getBalances('binance-usds-m')).resolves.toMatchObject({ data: { balances: { baseCurrency: 'USDT' } } })
    await expect(client.getPositions('binance-usds-m', 'derivatives')).resolves.toMatchObject({ data: { positions: [{ symbol: 'BTCUSDT' }] } })
    await expect(client.getOrders('binance-usds-m', ['7'])).resolves.toMatchObject({ data: { orders: [{ orderId: '7' }] } })
    await expect(client.getFills('binance-usds-m', 20)).resolves.toMatchObject({ data: { fills: [{ price: '100' }] } })
    await expect(client.getQuote('binance-usds-m', 'BTCUSDT')).resolves.toMatchObject({ data: { symbol: 'BTCUSDT', quote: { last: '100' } } })
    await expect(client.getHistorical('binance-usds-m', { contract: { symbol: 'BTCUSDT' }, params: { interval: '1h' } })).resolves.toMatchObject({ data: { bars: [{ close: '100' }] } })
    await expect(client.getHealth()).resolves.toMatchObject({ data: { health: { ok: true } } })
    await expect(client.getHealth('binance-usds-m')).resolves.toMatchObject({ data: { accountId: 'binance-usds-m', health: { status: 'healthy' } } })

    expect(calls.map((call) => `${call.method} ${new URL(call.url).pathname}`)).toEqual([
      'GET /api/trading/uta',
      'GET /api/trading/uta/binance-usds-m/account',
      'GET /api/trading/uta/binance-usds-m/account',
      'GET /api/trading/uta/binance-usds-m/positions',
      'GET /api/trading/uta/binance-usds-m/orders',
      'GET /api/trading/uta/binance-usds-m/trade-history',
      'GET /api/trading/uta/binance-usds-m/quote/BTCUSDT',
      'POST /api/trading/uta/binance-usds-m/historical',
      'GET /__uta/health',
      'GET /api/trading/uta',
    ])
    const historical = calls.find((call) => call.url.endsWith('/historical'))!
    expect(JSON.parse(historical.body!)).toEqual({ contract: { symbol: 'BTCUSDT' }, params: { interval: '1h' } })
    expect(historical.headers.has('authorization')).toBe(false)
    expect(historical.headers.get('cache-control')).toBe('no-store')
  })

  it('defaults to explicit UNAVAILABLE when UTA is not reachable', async () => {
    const client = createAliceUTAClient({ baseUrl: 'http://127.0.0.1:47333', fetchImpl: vi.fn(async () => { throw new Error('connection refused') }), now: observedAt })
    await expect(client.getPositions('missing')).resolves.toMatchObject({
      status: 'UNAVAILABLE', data: null, source: 'uta', observedAt: '2026-09-01T00:00:00.000Z', error: { code: 'NETWORK_ERROR' },
    })
  })

  it('rejects writes rather than exposing an order-entry path', () => {
    const client = createAliceUTAClient({ baseUrl: 'http://127.0.0.1:47333' })
    expect(() => client.rejectWrite('placeOrder')).toThrow('read-only')
    expect('placeOrder' in client).toBe(false)
    expect('cancelOrder' in client).toBe(false)
  })

  it('serves per-account resources through GET only and never forwards credentials', async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => fetchResponse({ baseCurrency: 'USDT', netLiquidation: '1' }, 200))
    const client = createAliceUTAClient({ baseUrl: 'http://127.0.0.1:47333', fetchImpl, now: observedAt })
    const handler = createAccountResourceHandler(client)
    const response = await handler(new Request('http://katana.test/api/account/demo?resource=balances'), { params: Promise.resolve({ accountId: 'demo' }) })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ status: 'LIVE', data: { accountId: 'demo' } })
    expect(fetchImpl).toHaveBeenCalledWith(expect.stringContaining('/api/trading/uta/demo/account'), expect.objectContaining({ method: 'GET' }))
  })
})
