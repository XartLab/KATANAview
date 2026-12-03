// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { requestKitHistory } from './kit-history'

const endpoint = { url: 'http://127.0.0.1:50123', token: 'secret-token' }
describe('local KiT history client', () => {
  it('uses bearer authentication for explicit start', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify({ status: 'running' }), { status: 202 }))
    expect(await requestKitHistory(endpoint, 'start', fetcher)).toEqual({ status: 'running' })
    const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('http://127.0.0.1:50123/kit/history/start')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${endpoint.token}`)
  })
  it('rejects a fabricated ready result and non-loopback service', async () => {
    const fetcher = async () => new Response(JSON.stringify({ status: 'ready' }))
    await expect(requestKitHistory(endpoint, 'status', fetcher)).rejects.toThrow()
    await expect(requestKitHistory({ ...endpoint, url: 'http://evil.test:123' }, 'status', fetcher)).rejects.toThrow()
  })
})
