import { describe, expect, it } from 'vitest'
import { POST } from './route'

const order = {
  mode: 'live',
  kind: 'limit',
  symbol: 'AAPL',
  side: 'buy',
  qty: 1,
  price: 100,
  clientOrderId: 'client-api-1',
  idempotencyKey: 'idem-api-1',
}

describe('POST /api/trading/orders', () => {
  it('fails closed with 503 when server authentication is unavailable', async () => {
    const response = await POST(new Request('http://localhost/api/trading/orders', {
      method: 'POST',
      body: JSON.stringify(order),
      headers: { 'x-trading-permission': 'trade', 'x-human-confirmed': 'true' },
    }))
    expect(response.status).toBe(503)
    expect(response.headers.get('cache-control')).toBe('no-store')
    expect(await response.json()).toMatchObject({ status: 'rejected', code: 'AUTH_UNAVAILABLE' })
  })

  it('does not treat a client permission header as authentication', async () => {
    const response = await POST(new Request('http://localhost/api/trading/orders', {
      method: 'POST',
      body: JSON.stringify({ ...order, mode: 'paper' }),
      headers: { 'x-trading-permission': 'trade' },
    }))
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ status: 'rejected', code: 'AUTH_UNAVAILABLE' })
  })
  it('fails closed on credentials or malformed JSON', async () => {
    const withPassword = await POST(new Request('http://localhost/api/trading/orders', {
      method: 'POST',
      body: JSON.stringify({ ...order, mode: 'paper', password: 'never-accept' }),
    }))
    expect(withPassword.status).toBe(503)
    expect(await withPassword.json()).toMatchObject({ status: 'rejected', code: 'AUTH_UNAVAILABLE' })

    const malformed = await POST(new Request('http://localhost/api/trading/orders', { method: 'POST', body: '{' }))
    expect(malformed.status).toBe(400)
    expect(await malformed.json()).toMatchObject({ status: 'rejected', code: 'INVALID_REQUEST' })
  })
})
