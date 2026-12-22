// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import { describeConnection, type ConnectionContext } from '../connect/connection-state'
import { defaultName, needsForm, newConnection, openSourceIds, providerInfo, providerName } from '../connect/connection'
import { callTdxLocal } from './tdx-local'

const endpoint = { url: 'http://127.0.0.1:1', token: 'tok' }
const reply = (status: number, body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status }))

describe('本地通达信连接', () => {
  it('提供方：读本机文件夹，没有密钥；名字就是提供方的名字，不写「公开行情」「实盘」', () => {
    expect(providerInfo('tdx-local')).toMatchObject({ localPath: true })
    expect(providerInfo('tdx-local').fields.some((field) => field.secret)).toBe(false)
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

describe('本地通达信连接的状态与用法', () => {
  const context = (local: ConnectionContext['local']): ConnectionContext => ({
    service: { status: 'connected', version: '1', latencyMs: 1 },
    link: { status: 'up', version: '1' },
    info: null,
    local,
  })
  const row = newConnection({ id: 'c1', provider: 'tdx-local' })

  it('添加要先填路径（不是点一下就连）；它不供本机服务里的数据源，不进开着的数据源', () => {
    expect(needsForm('tdx-local')).toBe(true)
    expect(needsForm('binance')).toBe(false)
    expect(openSourceIds([{ ...row, on: true }])).toEqual([])
  })

  it('服务里路径能用：行情已连接；账户与下单不适用；没有 on 也一样（路径存着就是连着）', () => {
    const channels = describeConnection(row, context({ path: '/tdx/vipdoc', state: 'ready' }))
    expect(channels.market).toMatchObject({ status: { kind: 'connected' }, text: '已连接' })
    expect(channels.account.status).toMatchObject({ kind: 'unavailable', na: true })
    expect(channels.trading.status).toMatchObject({ kind: 'unavailable', na: true })
  })

  it('目录不对：出错并写服务给的原因；没填路径是未配置；还没问到是正在验证；问不到服务是不可用', () => {
    const wrong = describeConnection(row, context({ path: '/gone', state: 'error', reason: '这个路径不存在' }))
    expect(wrong.market).toMatchObject({ status: { kind: 'error', reason: '这个路径不存在' }, led: 'danger' })
    expect(describeConnection(row, context({ path: null, state: 'not_configured' })).market.status.kind).toBe(
      'unconfigured',
    )
    expect(describeConnection(row, context(undefined)).market.status.kind).toBe('verifying')
    expect(describeConnection(row, context(null)).market.status.kind).toBe('unavailable')
  })
})
