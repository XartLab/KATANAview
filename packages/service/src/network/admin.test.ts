// SPDX-License-Identifier: AGPL-3.0-only
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { generateToken, MAIN_PRINCIPAL } from '../access.ts'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createService, type Service } from '../server.ts'
import { goodHeaders, send } from '../test-support.ts'
import { createNetwork, PROXY_VAULT_NAME } from './network.ts'

// 出网代理设置的 HTTP 接口（#1609）：过同样的三关、只给 ui 角色、凭据只进不出、请求体不回显、测试不存。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const JSON_HEADERS = { 'content-type': 'application/json' }
const AUTH = { username: 'proxy-user', password: 'proxy-pass-123' }

let service: Service | null = null
let upstream: Server | null = null
afterEach(async () => {
  vi.unstubAllEnvs()
  await service?.close()
  await new Promise<void>((resolve) => (upstream ? upstream.close(() => resolve()) : resolve()))
  service = null
  upstream = null
})

async function start(options: { network?: boolean } = {}) {
  for (const key of [
    'HTTPS_PROXY',
    'https_proxy',
    'HTTP_PROXY',
    'http_proxy',
    'ALL_PROXY',
    'all_proxy',
    'NO_PROXY',
    'no_proxy',
  ])
    vi.stubEnv(key, '')
  const vault = createMemoryVault()
  const network = createNetwork({
    vault,
    probe: { url: 'http://okx.test/api/v5/public/time', timeoutMs: 500 },
  })
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    ...(options.network === false ? {} : { network }),
    dev: {
      resolveToken: (token) => (token === 'agent-token' ? { principal: MAIN_PRINCIPAL, role: 'agent' } : null),
      route: async () => false,
    },
  })
  const port = await service.listen()
  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    send({
      port,
      path,
      method,
      headers: { ...goodHeaders(port, ORIGIN, TOKEN), ...(body === undefined ? {} : JSON_HEADERS), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    })
  const json = (reply: { body: string }) => JSON.parse(reply.body) as Record<string, any>
  return { port, call, json, network, vault }
}

describe('GET /network/proxy', () => {
  it('默认：跟随系统，凭据没存，保险箱可用', async () => {
    const { call, json } = await start()
    const reply = await call('GET', '/network/proxy')
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({
      mode: 'system',
      custom: null,
      credentials: 'none',
      vault: { state: 'ready' },
      effective: { source: 'direct' },
    })
  })

  it('过同样的关：没有 token 401，Origin 不对 403 且不带 CORS 头，agent 角色 403', async () => {
    const { port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    expect(
      (await send({ port, path: '/network/proxy', headers: { ...headers, authorization: 'Bearer nope' } })).status,
    ).toBe(401)
    const foreign = await send({
      port,
      path: '/network/proxy',
      headers: { ...headers, origin: 'https://evil.example' },
    })
    expect(foreign.status).toBe(403)
    expect(foreign.headers['access-control-allow-origin']).toBeUndefined()
    expect(
      (await send({ port, path: '/network/proxy', headers: { ...headers, authorization: 'Bearer agent-token' } }))
        .status,
    ).toBe(403)
  })

  it('服务没挂这一族接口时 404', async () => {
    const { call } = await start({ network: false })
    expect((await call('GET', '/network/proxy')).status).toBe(404)
  })
})

describe('PUT /network/proxy', () => {
  const CUSTOM = { mode: 'custom', type: 'socks5', host: 'proxy.example', port: 1080 }

  it('存并生效；回现状；凭据进保险箱、回答里没有', async () => {
    const { call, json, vault, network } = await start()
    const reply = await call('PUT', '/network/proxy', { ...CUSTOM, auth: AUTH })
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({
      mode: 'custom',
      custom: { type: 'socks5', host: 'proxy.example', port: 1080 },
      credentials: 'saved',
      effective: { source: 'custom', scheme: 'socks5h', host: 'proxy.example', port: 1080 },
    })
    expect(reply.body).not.toContain(AUTH.username)
    expect(reply.body).not.toContain(AUTH.password)
    expect(vault.read(PROXY_VAULT_NAME)).toMatchObject({ ok: true, value: AUTH })
    expect(network.state().mode).toBe('custom')
    const again = await call('GET', '/network/proxy')
    expect(again.body).not.toContain(AUTH.password)
    expect(json(again).credentials).toBe('saved')
  })

  it('格式不对 400，不回显请求体；请求体不是 JSON 或太大也不回显', async () => {
    const { call, json, network } = await start()
    const bad = await call('PUT', '/network/proxy', { ...CUSTOM, host: 'leak@host', port: 99999, auth: AUTH })
    expect(bad.status).toBe(400)
    expect(json(bad).error).toBe('invalid')
    expect(bad.body).not.toContain('leak')
    expect(bad.body).not.toContain(AUTH.password)
    expect((await call('PUT', '/network/proxy', '{nope')).status).toBe(400)
    expect((await call('PUT', '/network/proxy', 'x'.repeat(5000))).status).toBe(413)
    expect(network.state().mode).toBe('system')
  })

  it('要求 application/json；别的方法 405', async () => {
    const { call, port } = await start()
    const headers = goodHeaders(port, ORIGIN, TOKEN)
    expect((await send({ port, path: '/network/proxy', method: 'PUT', headers, body: '{}' })).status).toBe(415)
    expect((await call('DELETE', '/network/proxy')).status).toBe(405)
  })

  it('保险箱用不了又要存凭据：409，什么也不改', async () => {
    for (const key of ['HTTPS_PROXY', 'https_proxy']) vi.stubEnv(key, '')
    service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1.0.0',
      network: createNetwork({}),
    })
    const port = await service.listen()
    const put = (body: unknown) =>
      send({
        port,
        path: '/network/proxy',
        method: 'PUT',
        headers: { ...goodHeaders(port, ORIGIN, TOKEN), ...JSON_HEADERS },
        body: JSON.stringify(body),
      })
    const refused = await put({ ...CUSTOM, auth: AUTH })
    expect(refused.status).toBe(409)
    expect(JSON.parse(refused.body).error).toBe('vault_unavailable')
    expect(refused.body).not.toContain(AUTH.password)
    expect((await put(CUSTOM)).status).toBe(200)
  })
})

describe('POST /network/proxy/test', () => {
  async function fakeOkxProxy() {
    const seen: string[] = []
    upstream = createServer((request, response) => {
      seen.push(`${request.method} ${request.url}`)
      response.writeHead(200, { 'content-type': 'application/json' }).end('{"code":"0","msg":"","data":[{"ts":"1"}]}')
    })
    await new Promise<void>((resolve) => upstream!.listen(0, '127.0.0.1', resolve))
    return { port: (upstream.address() as AddressInfo).port, seen }
  }

  it('试表单里现填的设置：通了回延迟，不存', async () => {
    const { call, json, network } = await start()
    const proxy = await fakeOkxProxy()
    const reply = await call('POST', '/network/proxy/test', {
      mode: 'custom',
      type: 'http',
      host: '127.0.0.1',
      port: proxy.port,
    })
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({ ok: true })
    expect(typeof json(reply).latencyMs).toBe('number')
    expect(proxy.seen).toEqual(['GET http://okx.test/api/v5/public/time'])
    expect(network.state().mode).toBe('system')
  })

  it('没有 mode（{}）试现在的设置', async () => {
    const { call, json, network } = await start()
    const proxy = await fakeOkxProxy()
    network.update({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } })
    expect(json(await call('POST', '/network/proxy/test', {}))).toMatchObject({ ok: true })
    expect(proxy.seen).toHaveLength(1)
  })

  it('不通：200 带 ok:false、错误类和一句话；没有凭据', async () => {
    const { call, json } = await start()
    const reply = await call('POST', '/network/proxy/test', {
      mode: 'custom',
      type: 'http',
      host: '127.0.0.1',
      port: 1,
      auth: AUTH,
    })
    expect(reply.status).toBe(200)
    expect(json(reply)).toMatchObject({ ok: false, error: 'network' })
    expect(reply.body).not.toContain(AUTH.password)
  })

  it('格式不对 400；GET 405', async () => {
    const { call } = await start()
    expect((await call('POST', '/network/proxy/test', { mode: 'custom', host: '' })).status).toBe(400)
    expect((await call('GET', '/network/proxy/test')).status).toBe(405)
  })
})
