// SPDX-License-Identifier: AGPL-3.0-only
import { Agent, createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createRestClient } from '../exchanges/binance/rest.ts'
import { createAgentFetch } from './agent-fetch.ts'
import { createNetwork } from './network.ts'

const servers: Server[] = []
afterEach(async () => {
  vi.unstubAllEnvs()
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
})

async function listen(server: Server) {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

describe('经 agent 的 fetch', () => {
  it('GET：状态、响应头、json()，请求头原样发出', async () => {
    const seen: string[] = []
    const port = await listen(
      createServer((request, response) => {
        seen.push(`${request.method} ${request.url} ${request.headers.accept}`)
        response.writeHead(200, { 'content-type': 'application/json', 'x-mbx-used-weight-1m': '7' }).end('{"a":1}')
      }),
    )
    const fetcher = createAgentFetch(new Agent())
    const reply = await fetcher(`http://127.0.0.1:${port}/x?y=1`, { headers: { accept: 'application/json' } })
    expect(reply.status).toBe(200)
    expect(reply.headers.get('x-mbx-used-weight-1m')).toBe('7')
    expect(await reply.json()).toEqual({ a: 1 })
    expect(seen).toEqual(['GET /x?y=1 application/json'])
  })

  it('非 2xx 照样回 Response（由调用方看状态）；204 没有 body', async () => {
    const port = await listen(
      createServer((request, response) => {
        if (request.url === '/empty') response.writeHead(204).end()
        else response.writeHead(429, { 'retry-after': '3' }).end('{"code":-1003}')
      }),
    )
    const fetcher = createAgentFetch(new Agent())
    const limited = await fetcher(`http://127.0.0.1:${port}/a`)
    expect([limited.status, limited.ok, limited.headers.get('retry-after')]).toEqual([429, false, '3'])
    void limited.body?.cancel()
    const empty = await fetcher(`http://127.0.0.1:${port}/empty`)
    expect([empty.status, empty.body]).toEqual([204, null])
  })

  it('signal 取消：请求中止，抛出取消的原因', async () => {
    const port = await listen(createServer(() => {}))
    const fetcher = createAgentFetch(new Agent())
    const controller = new AbortController()
    const pending = fetcher(`http://127.0.0.1:${port}/slow`, { signal: controller.signal })
    controller.abort(new Error('cancelled'))
    await expect(pending).rejects.toThrow('cancelled')
    await expect(
      fetcher(`http://127.0.0.1:${port}/`, { signal: AbortSignal.abort(new Error('early')) }),
    ).rejects.toThrow('early')
  })

  it('不支持的方法与协议直接拒绝', async () => {
    const fetcher = createAgentFetch(new Agent())
    await expect(fetcher('http://127.0.0.1:1/', { method: 'POST' })).rejects.toThrow(TypeError)
    await expect(fetcher('ftp://127.0.0.1/')).rejects.toThrow(TypeError)
  })
})

describe('币安的 REST 经出口（设置里选自定义）', () => {
  it('请求发给设置里的代理（http 目标走绝对地址的 GET）', async () => {
    for (const key of ['HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy'])
      vi.stubEnv(key, '')
    const seen: string[] = []
    const port = await listen(
      createServer((request, response) => {
        seen.push(`${request.method} ${request.url}`)
        response.writeHead(200, { 'content-type': 'application/json' }).end('[{"symbol":"BTCUSDT"}]')
      }),
    )
    const network = createNetwork()
    network.update({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port } })
    const client = createRestClient({ product: 'spot', base: 'http://binance.test', fetch: network.fetch })
    expect(await client.get('/api/v3/ticker/24hr', { symbol: 'BTCUSDT' }, 1)).toEqual([{ symbol: 'BTCUSDT' }])
    expect(seen).toEqual(['GET http://binance.test/api/v3/ticker/24hr?symbol=BTCUSDT'])
  })
})
