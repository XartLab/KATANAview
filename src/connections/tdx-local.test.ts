// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { defaultName, newConnection, providerInfo, providerName } from './connection'
import { callTdxLocal } from './tdx-local'

const endpoint = { url: 'http://127.0.0.1:1', token: 'tok' }
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }))

describe('本地通达信连接', () => {
  it('提供方：读本机文件夹，没有密钥；名字就是提供方的名字，不写「公开行情」「实盘」', () => {
    expect(providerInfo('tdx-local')).toMatchObject({ secrets: [], localPath: true })
    expect(providerInfo('binance').localPath).toBeUndefined()
    expect(providerName('tdx-local')).toBe('本地通达信')
    expect(defaultName('tdx-local', 'live')).toBe('本地通达信')
    expect(newConnection({ id: 'c1', provider: 'tdx-local' })).toMatchObject({
      name: '本地通达信',
      autoName: true,
      fields: {},
    })
  })
})

describe('/tdx-local 调用', () => {
  it('PUT：请求体只有路径，Authorization 是服务的 token；回的是解析后的 vipdoc 路径', async () => {
    const fetchImpl = vi.fn((_url: string, _init?: RequestInit) => reply(200, { path: '/tdx/vipdoc', state: 'ready' }))
    const result = await callTdxLocal(endpoint, 'PUT', '/tdx', fetchImpl as unknown as typeof fetch)
    expect(result).toEqual({ ok: true, path: '/tdx/vipdoc', state: 'ready' })
    const [url, init] = fetchImpl.mock.calls[0]!
    expect(url).toBe('http://127.0.0.1:1/tdx-local')
    expect(init?.method).toBe('PUT')
    expect(JSON.parse(init?.body as string)).toEqual({ path: '/tdx' })
    expect(new Headers(init?.headers).get('Authorization')).toBe('Bearer tok')
  })

  it('服务校验没过（422）：原因翻成界面语言原样给表单，什么也没存', async () => {
    const result = await callTdxLocal(endpoint, 'PUT', '/nope', (() =>
      reply(422, {
        error: 'not_found',
        message: { id: 'service.tdxLocal.pathMissing', message: '这个路径不存在' },
      })) as unknown as typeof fetch)
    expect(result).toEqual({ ok: false, message: '这个路径不存在' })
  })

  it('GET：填了但现在不能用是 error 带原因；没填是 path 为 null', async () => {
    const error = await callTdxLocal(endpoint, 'GET', undefined, (() =>
      reply(200, {
        path: '/gone',
        state: 'error',
        reason: { id: 'service.tdxLocal.pathMissing', message: '这个路径不存在' },
      })) as unknown as typeof fetch)
    expect(error).toEqual({ ok: true, path: '/gone', state: 'error', reason: '这个路径不存在' })
    const none = await callTdxLocal(endpoint, 'GET', undefined, (() =>
      reply(200, { path: null, state: 'not_configured' })) as unknown as typeof fetch)
    expect(none).toEqual({ ok: true, path: null, state: 'not_configured' })
  })

  it('连不上服务、认不得的回答、401：都是失败带话，不当成功', async () => {
    const down = await callTdxLocal(endpoint, 'GET', undefined, (() =>
      Promise.reject(new Error('x'))) as unknown as typeof fetch)
    expect(down).toMatchObject({ ok: false, message: '连不上本机服务' })
    const odd = await callTdxLocal(endpoint, 'GET', undefined, (() =>
      reply(200, { hello: 1 })) as unknown as typeof fetch)
    expect(odd).toMatchObject({ ok: false })
    const unauthorized = await callTdxLocal(endpoint, 'GET', undefined, (() =>
      reply(401, {})) as unknown as typeof fetch)
    expect(unauthorized.ok).toBe(false)
  })
})
