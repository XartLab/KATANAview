// SPDX-License-Identifier: AGPL-3.0-only
// A 股数据源的能力路由在界面一侧（#1614）：请求（地址、方法、token、请求体）、回答的校验、状态码对上失败的种类。不连网络：fetch 是假的。
import { beforeAll, describe, expect, it } from 'vite-plus/test'
import { activateLocale } from '../../i18n/i18n'
import { ashareRoutingClient } from './ashare-routing'

beforeAll(() => activateLocale('zh-CN'))

const ENDPOINT = { url: 'http://127.0.0.1:4100', token: 'ui-token' }
const ROW = {
  id: 'bars.daily',
  label: { id: 'service.ashare.cap.daily', message: '日K' },
  default: 'ashare',
  defaultName: { id: 'service.ashare.name', message: 'A 股公开数据' },
  effective: 'sim',
  effectiveName: { id: 'service.sim.name', message: '模拟行情' },
  usable: true,
  candidates: [
    { id: 'ashare', name: { id: 'service.ashare.name', message: 'A 股公开数据' } },
    { id: 'sim', name: { id: 'service.sim.name', message: '模拟行情' } },
  ],
  pending: [{ id: 'tdx', name: 'Local TDX', reason: { code: 'not_configured', text: 'folder missing' } }],
}

function fake(status: number, body: unknown) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(body === undefined ? 'not json' : JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { calls, client: ashareRoutingClient(ENDPOINT, fetchImpl) }
}

describe('A 股数据源的能力路由：管理接口', () => {
  it('读：GET /ashare/routing 带界面的 token；回答校验过才算', async () => {
    const { calls, client } = fake(200, { capabilities: [ROW] })
    const result = await client.get()
    expect(result.ok && result.value[0]).toMatchObject({
      id: 'bars.daily',
      effective: 'sim',
      usable: true,
      pending: [{ id: 'tdx', reason: { code: 'not_configured' } }],
    })
    expect(calls[0].url).toBe('http://127.0.0.1:4100/ashare/routing')
    expect(calls[0].init.method).toBe('GET')
    expect((calls[0].init.headers as Record<string, string>).Authorization).toBe('Bearer ui-token')
    expect(await fake(200, { capabilities: [{ ...ROW, usable: 'yes' }] }).client.get()).toMatchObject({
      ok: false,
      error: 'other',
    })
    expect(await fake(200, { capabilities: [{ ...ROW, pending: [{ id: 'x' }] }] }).client.get()).toMatchObject({
      ok: false,
    })
  })

  it('财务报表那一行（#3021）：背后的上游与最近一次取数照收；形状不对算整张不对', async () => {
    const row = {
      ...ROW,
      id: 'financials',
      effective: 'ashare',
      effectiveName: { id: 'service.ashare.name', message: 'A 股公开数据' },
      effectiveUpstream: { id: 'service.ashare.upstream.eastmoneyF10', message: '东方财富 F10' },
      lastFetch: { source: 'ashare', at: 1_700_000_000_000, ok: false, error: '上游 503' },
    }
    const result = await fake(200, { capabilities: [row] }).client.get()
    expect(result.ok && result.value[0]).toMatchObject({
      id: 'financials',
      effectiveUpstream: { message: '东方财富 F10' },
      lastFetch: { source: 'ashare', ok: false, error: '上游 503' },
    })
    const ok = await fake(200, {
      capabilities: [{ ...row, lastFetch: { source: 'ashare', at: 1, ok: true } }],
    }).client.get()
    expect(ok.ok && ok.value[0].lastFetch).toEqual({ source: 'ashare', at: 1, ok: true })
    expect(
      await fake(200, { capabilities: [{ ...row, lastFetch: { source: 'ashare', ok: true } }] }).client.get(),
    ).toMatchObject({
      ok: false,
    })
    expect(await fake(200, { capabilities: [{ ...row, effectiveUpstream: 3 }] }).client.get()).toMatchObject({
      ok: false,
    })
  })

  it('选：PUT /ashare/routing/<能力> 带 {source}，回改完的全部能力', async () => {
    const { calls, client } = fake(200, { capabilities: [ROW] })
    expect((await client.select('bars.daily', 'sim')).ok).toBe(true)
    expect(calls[0].url).toBe('http://127.0.0.1:4100/ashare/routing/bars.daily')
    expect(calls[0].init.method).toBe('PUT')
    expect(calls[0].init.body).toBe(JSON.stringify({ source: 'sim' }))
  })

  it('状态码对上失败：404 是服务没有这一族（不显示这一节）、422 是选不上并带原因、403 没权限、连不上是 network', async () => {
    expect(await fake(404, { error: 'not_found' }).client.get()).toMatchObject({ ok: false, error: 'unavailable' })
    expect(await fake(403, { error: 'forbidden' }).client.get()).toMatchObject({ ok: false, error: 'unauthorized' })
    const notReady = await fake(422, {
      error: 'not_ready',
      reason: { code: 'not_configured', text: 'folder missing' },
    }).client.select('bars.daily', 'tdx')
    expect(notReady).toMatchObject({ ok: false, error: 'rejected', message: '这个数据源现在不能用：folder missing' })
    expect(await fake(422, { error: 'not_declared' }).client.select('quotes', 'sim')).toMatchObject({
      ok: false,
      message: '这个数据源不提供这项数据',
    })
    const offline = ashareRoutingClient(ENDPOINT, (async () => {
      throw new Error('down')
    }) as unknown as typeof fetch)
    expect(await offline.get()).toMatchObject({ ok: false, error: 'network' })
  })
})
