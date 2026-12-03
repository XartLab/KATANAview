// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { requestKit } from './kit-monitor'

const endpoint = { url: 'http://127.0.0.1:50123', token: 'secret-token' }

describe('KiT local service client', () => {
  it('starts through the authenticated local service and checks the returned shape', async () => {
    const fetcher = vi.fn(
      async () => new Response(JSON.stringify({ status: 'starting', source: 'OKX public', rows: [] }), { status: 202 }),
    )
    const value = await requestKit(endpoint, 'start', fetcher)
    expect(value.status).toBe('starting')
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:50123/kit/start')
    expect(url).not.toContain(endpoint.token)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${endpoint.token}`)
  })

  it('rejects malformed responses instead of displaying fabricated model data', async () => {
    const fetcher = async () => new Response(JSON.stringify({ status: 'running', source: 'simulated', rows: [] }))
    await expect(requestKit(endpoint, 'status', fetcher)).rejects.toThrow()
  })
  it('rejects a forecast trajectory that does not match its input time', async () => {
    const inputEnd = 1_800_000_000_000
    const row = {
      symbol: 'BTC-USDT-SWAP',
      scale: '1m',
      nativeScale: '1m',
      status: 'ready',
      mode: 'native',
      inputClose: 10,
      inputEnd,
      generatedAt: inputEnd,
      targetStart: inputEnd,
      targetEnd: inputEnd + 60_000,
      samples: 1,
      close: { q05: 10, q50: 10, q95: 10 },
      history: [[inputEnd - 60_000, 10, 11, 9, 10, 1, '1']],
      trajectory: { times: [inputEnd + 120_000], paths: [[10]] },
    }
    const fetcher = async () => new Response(JSON.stringify({ status: 'running', source: 'OKX public', rows: [row] }))
    await expect(requestKit(endpoint, 'status', fetcher)).rejects.toThrow('不合法')
  })
})
