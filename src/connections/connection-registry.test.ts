// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { newConnection } from './connection'
import { createConnectionRegistry } from './connection-registry'

const endpoint = { url: 'http://127.0.0.1:1234', token: 'T' }
const row = {
  id: 'c1',
  name: 'n',
  provider: 'okx',
  env: 'demo',
  autoConnect: true,
  fields: {},
  on: true,
  manual: false,
}
const reply = (status: number, body: unknown) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

describe('连接列表的服务客户端', () => {
  it('四个调用各走各的路径与方法，PUT 只带不保密的设置', async () => {
    const calls: { url: string; method: string; body: unknown }[] = []
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url: url.replace(endpoint.url, ''), method: init.method ?? 'GET', body: init.body })
      return reply(200, { connections: [row] })
    }) as unknown as typeof fetch
    const registry = createConnectionRegistry(endpoint, fetchImpl)
    expect(await registry.list()).toMatchObject({ ok: true, connections: [{ id: 'c1', on: true }] })
    await registry.put({ ...newConnection({ id: 'c1', provider: 'okx' }), on: true })
    await registry.setOn('c1', false)
    await registry.remove('c1')
    expect(calls.map((item) => [item.method, item.url])).toEqual([
      ['GET', '/connection-list'],
      ['PUT', '/connection-list/c1'],
      ['POST', '/connection-list/c1/on'],
      ['DELETE', '/connection-list/c1'],
    ])
    expect(JSON.parse(calls[1]!.body as string)).not.toHaveProperty('on')
    expect(JSON.parse(calls[2]!.body as string)).toEqual({ on: false })
  })

  it('服务回错误、连不上、回答看不懂都是带原因的失败', async () => {
    const make = (impl: () => Promise<Response>) => createConnectionRegistry(endpoint, impl as unknown as typeof fetch)
    expect(await make(() => reply(409, { error: 'too_many' })).list()).toMatchObject({ ok: false })
    expect(await make(() => Promise.reject(new Error('x'))).list()).toMatchObject({ ok: false })
    expect(await make(() => reply(200, { connections: 1 })).list()).toMatchObject({ ok: false })
  })
})
