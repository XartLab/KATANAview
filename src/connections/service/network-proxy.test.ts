// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { createNetworkProxyClient, parseProxyState } from './network-proxy'

const endpoint = { url: 'http://127.0.0.1:5555', token: 'tok' }
const reply = (status: number, json: unknown) =>
  Promise.resolve({ status, json: () => Promise.resolve(json) } as unknown as Response)

const STATE = {
  mode: 'custom',
  custom: { type: 'socks5', host: 'proxy.example', port: 1080 },
  credentials: 'saved',
  vault: { state: 'ready' },
  persistent: true,
  effective: { source: 'custom', scheme: 'socks5h', host: 'proxy.example', port: 1080 },
}

describe('代理设置的现状', () => {
  it('形状对的认，没有任何凭据字段', () => {
    expect(parseProxyState(STATE)).toEqual(STATE)
    expect(parseProxyState({ ...STATE, mode: 'system', custom: null, effective: { source: 'direct' } })).toMatchObject({
      mode: 'system',
      custom: null,
      effective: { source: 'direct' },
    })
    expect(parseProxyState({ ...STATE, effective: { source: 'invalid' } })).toMatchObject({
      effective: { source: 'invalid' },
    })
  })

  it('保险箱用不了：原因是消息描述符就翻成界面语言的字', () => {
    const parsed = parseProxyState({
      ...STATE,
      vault: { state: 'unavailable', reason: { id: 'service.network.noVault', message: '没有可用的保险箱' } },
    })
    expect(parsed?.vault).toEqual({ state: 'unavailable', reason: expect.any(String) })
  })

  it.each([
    ['模式不认得', { ...STATE, mode: 'pac' }],
    ['凭据状态不认得', { ...STATE, credentials: 'yes' }],
    ['custom 缺字段', { ...STATE, custom: { type: 'http', host: 'x' } }],
    ['保险箱没写状态', { ...STATE, vault: {} }],
    ['effective 不对', { ...STATE, effective: { source: 'custom' } }],
    ['不是对象', 'x'],
  ])('%s：不认', (_name, json) => {
    expect(parseProxyState(json)).toBeNull()
  })
})

describe('跟服务说话', () => {
  it('GET 与 PUT：带 token；PUT 把自定义展开成 type / host / port，auth 不给就不带（保留）', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    const fetchImpl = ((url: string, init: RequestInit) => {
      calls.push({ url, init })
      return reply(200, STATE)
    }) as unknown as typeof fetch
    const client = createNetworkProxyClient(endpoint, fetchImpl)
    expect(await client.get()).toMatchObject({ ok: true, state: { mode: 'custom' } })
    await client.save({ mode: 'custom', custom: { type: 'http', host: 'h.example', port: 80 } })
    await client.save({ mode: 'none', auth: null })
    await client.save({
      mode: 'custom',
      custom: { type: 'http', host: 'h', port: 1 },
      auth: { username: 'u', password: 'p' },
    })
    expect(calls.map((call) => [call.init.method, call.url.replace(endpoint.url, '')])).toEqual([
      ['GET', '/network/proxy'],
      ['PUT', '/network/proxy'],
      ['PUT', '/network/proxy'],
      ['PUT', '/network/proxy'],
    ])
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
    expect(JSON.parse(calls[1]!.init.body as string)).toEqual({
      mode: 'custom',
      type: 'http',
      host: 'h.example',
      port: 80,
    })
    expect(JSON.parse(calls[2]!.init.body as string)).toEqual({ mode: 'none', auth: null })
    expect(JSON.parse(calls[3]!.init.body as string)).toEqual({
      mode: 'custom',
      type: 'http',
      host: 'h',
      port: 1,
      auth: { username: 'u', password: 'p' },
    })
  })

  it('错误：服务的一句话带出来，网络断了是 network，不泄露请求体', async () => {
    const refused = createNetworkProxyClient(endpoint, (() =>
      reply(409, { error: 'vault_unavailable', message: '保险箱用不了' })) as unknown as typeof fetch)
    expect(await refused.save({ mode: 'none' })).toEqual({
      ok: false,
      error: 'vault_unavailable',
      message: '保险箱用不了',
    })
    const down = createNetworkProxyClient(endpoint, (() =>
      Promise.reject(new Error('boom pass-123'))) as unknown as typeof fetch)
    const result = await down.save({
      mode: 'custom',
      custom: { type: 'http', host: 'h', port: 1 },
      auth: { username: 'u', password: 'pass-123' },
    })
    expect(result).toMatchObject({ ok: false, error: 'network' })
    expect(JSON.stringify(result)).not.toContain('pass-123')
    expect(
      await createNetworkProxyClient(endpoint, (() => reply(401, {})) as unknown as typeof fetch).get(),
    ).toMatchObject({
      ok: false,
      error: 'unauthorized',
    })
  })

  it('测试：POST /network/proxy/test，不给设置就发 {}；通了回延迟，不通回原因', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => reply(200, { ok: true, latencyMs: 87 }))
    const client = createNetworkProxyClient(endpoint, fetchImpl as unknown as typeof fetch)
    expect(await client.test()).toEqual({ ok: true, latencyMs: 87 })
    expect(fetchImpl.mock.calls[0]![0]).toBe(`${endpoint.url}/network/proxy/test`)
    expect(JSON.parse(fetchImpl.mock.calls[0]![1]!.body as string)).toEqual({})
    await client.test({ mode: 'custom', custom: { type: 'socks5', host: 'h', port: 2 } })
    expect(JSON.parse(fetchImpl.mock.calls[1]![1]!.body as string)).toEqual({
      mode: 'custom',
      type: 'socks5',
      host: 'h',
      port: 2,
    })
    const bad = createNetworkProxyClient(endpoint, (() =>
      reply(200, { ok: false, error: 'timeout', message: '超时' })) as unknown as typeof fetch)
    expect(await bad.test()).toEqual({ ok: false, error: 'timeout', message: '超时' })
  })
})
