// SPDX-License-Identifier: AGPL-3.0-only
// 按配置接的数据源的管理接口（#450 第 3 步，HTTP）：存、列、删配置；校验不过 422 带问题；试取一次（没存的配置也行）；
// token 走 /credentials/<id> 存进保险箱，回答与列表里只说存没存；删连接连 token 一起删；agent 角色碰不到。不连外网。
import type { IncomingMessage } from 'node:http'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../../access.ts'
import { createMemoryVault } from '../../dev/memory-vault.ts'
import { createService, type Service } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { createDataSourceAdmin, createSourceTokens } from './admin.ts'
import { createCustomSources } from './sources.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()

const CONFIG = `id: my-indices
name: Indices
auth: { type: bearer }
datasets:
  cn.indices:
    url: https://api.example.com/indices
    response_path: data
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }
    rpm: 6000
`

let service: Service | null = null
afterEach(async () => {
  await service?.close()
  service = null
})

async function start() {
  const vault = createMemoryVault()
  const seen: string[] = []
  const fetch = (async (_url: string, init: RequestInit) => {
    seen.push((init.headers as Record<string, string>).Authorization ?? '')
    return new Response(
      JSON.stringify({
        data: [
          { code: '000001.SH', pct: 0.5 },
          { code: '399001.SZ', pct: -1 },
        ],
      }),
      {
        headers: { 'content-type': 'application/json' },
      },
    )
  }) as unknown as typeof globalThis.fetch
  const tokens = createSourceTokens(vault)
  const custom = createCustomSources({ reserved: ['ashare'], tokenOf: tokens.tokenOf, fetch })
  service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.0.0',
    credentials: () => tokens.admins(custom),
    dataSources: createDataSourceAdmin(custom, tokens, { fetch }),
  })
  const port = await service.listen()
  const call = async (method: string, path: string, body?: unknown) => {
    const reply = await send({
      port,
      path,
      method,
      headers: {
        ...goodHeaders(port, ORIGIN, TOKEN),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> & unknown[] }
  }
  return { call, vault, seen, custom, tokens }
}

describe('/data-sources', () => {
  it('新加一个连接，列表里有原文和要不要 token；同 id 再加 409；路径的 id 和配置对不上 400；校验不过 422 带问题清单', async () => {
    const { call } = await start()
    expect((await call('GET', '/data-sources')).body).toEqual([])
    const saved = await call('POST', '/data-sources', { text: CONFIG })
    expect(saved.status).toBe(200)
    expect(saved.body).toEqual({
      id: 'my-indices',
      name: 'Indices',
      text: CONFIG,
      datasets: ['cn.indices'],
      auth: 'bearer',
      tokenStored: false,
      venue: null,
      schemas: [],
      admission: null,
    })
    expect((await call('GET', '/data-sources')).body).toHaveLength(1)
    // 新加的不悄悄盖掉已有的：同一个 id 再 POST 是 409，改要 PUT。
    expect((await call('POST', '/data-sources', { text: CONFIG })).status).toBe(409)
    expect((await call('PUT', '/data-sources/my-indices', { text: CONFIG })).status).toBe(200)
    expect((await call('PUT', '/data-sources/other', { text: CONFIG })).status).toBe(400)
    const invalid = await call('PUT', '/data-sources/my-indices', {
      text: CONFIG.replace('changePercent: percent', ''),
    })
    expect(invalid.status).toBe(422)
    expect(invalid.body.problems).toEqual([
      { path: ['datasets', 'cn.indices', 'formats'], code: 'missing_format', detail: 'changePercent' },
    ])
  })

  it('导入预览（#2377）：列出会登记的数据集；id 撞已有的给换标识的建议，按新标识再预览；内置的 id 也撞；不存、不动已有的', async () => {
    const { call } = await start()
    const free = await call('POST', '/data-sources/import-preview', { text: CONFIG })
    expect(free.status).toBe(200)
    expect(free.body).toMatchObject({
      id: 'my-indices',
      name: 'Indices',
      idState: 'free',
      suggestedId: null,
      auth: 'bearer',
      datasets: ['cn.indices'],
      schemas: [],
      text: CONFIG,
    })
    // 只预览，没有存
    expect((await call('GET', '/data-sources')).body).toEqual([])

    await call('POST', '/data-sources', { text: CONFIG })
    const taken = await call('POST', '/data-sources/import-preview', { text: CONFIG })
    expect(taken.body).toMatchObject({ idState: 'exists', suggestedId: 'my-indices-2' })
    const renamed = await call('POST', '/data-sources/import-preview', { text: CONFIG, id: 'my-indices-2' })
    expect(renamed.body).toMatchObject({ id: 'my-indices-2', idState: 'free' })
    expect(renamed.body.text).toContain('id: my-indices-2')
    expect(renamed.body.text).not.toContain('id: my-indices\n')
    // 已有的那份原样
    expect((await call('GET', '/data-sources')).body).toHaveLength(1)

    // 32 位的 id 撞了：建议截短再加后缀，仍然守 32 位的规则（#3015）
    const long = 'my-indices-with-a-very-long-id-x'
    expect(long).toHaveLength(32)
    await call('POST', '/data-sources', { text: CONFIG.replace('my-indices', long) })
    const longTaken = await call('POST', '/data-sources/import-preview', { text: CONFIG.replace('my-indices', long) })
    expect(longTaken.body).toMatchObject({ idState: 'exists', suggestedId: 'my-indices-with-a-very-long-id-2' })
    const suggested = (longTaken.body as unknown as { suggestedId: string }).suggestedId
    expect(suggested.length).toBeLessThanOrEqual(32)
    expect(
      (await call('POST', '/data-sources/import-preview', { text: CONFIG.replace('my-indices', long), id: suggested }))
        .body,
    ).toMatchObject({ idState: 'free' })

    const builtin = await call('POST', '/data-sources/import-preview', { text: CONFIG.replace('my-indices', 'ashare') })
    expect(builtin.body).toMatchObject({ idState: 'reserved', suggestedId: 'ashare-2' })
    // 路由名也不能当 id
    const route = await call('POST', '/data-sources/import-preview', { text: CONFIG.replace('my-indices', 'venues') })
    expect(route.body).toMatchObject({ idState: 'reserved' })

    const broken = await call('POST', '/data-sources/import-preview', {
      text: CONFIG.replace('changePercent: percent', ''),
    })
    expect(broken.status).toBe(422)
    expect(broken.body.problems).toEqual([
      { path: ['datasets', 'cn.indices', 'formats'], code: 'missing_format', detail: 'changePercent' },
    ])
    expect((await call('POST', '/data-sources/import-preview', {})).status).toBe(400)
  })

  it('试取一次：没存的配置也能试；token 先用请求里给的；回标准列（带单位）和前几行', async () => {
    const { call, seen } = await start()
    const preview = await call('POST', '/data-sources/preview', {
      text: CONFIG,
      dataset: 'cn.indices',
      token: 'try-me',
    })
    expect(preview.status).toBe(200)
    expect(preview.body).toMatchObject({ total: 2 })
    expect((preview.body.rows as unknown[])[0]).toMatchObject({ symbol: '000001.XSHG', changePercent: 0.5 })
    expect(
      (preview.body.columns as { name: string; unit?: string }[]).find((column) => column.name === 'changePercent'),
    ).toMatchObject({ unit: '%' })
    expect(seen).toEqual(['Bearer try-me'])
    const missing = await call('POST', '/data-sources/preview', { text: CONFIG, dataset: 'cn.indices' })
    expect(missing.status).toBe(502)
    expect(missing.body.reason).toMatchObject({ code: 'not_configured' })
  })

  it('token 经 /credentials/<id> 存进保险箱，回答里只说存没存；取表带上它；删连接连 token 一起删', async () => {
    const { call, vault, seen } = await start()
    expect((await call('GET', '/credentials/my-indices')).status).toBe(404)
    await call('PUT', '/data-sources/my-indices', { text: CONFIG })
    const stored = await call('PUT', '/credentials/my-indices', { token: 'secret-token' })
    expect(stored.status).toBe(200)
    expect(stored.body).toEqual({ vault: { state: 'ready' }, stored: true })
    expect(JSON.stringify((await call('GET', '/data-sources')).body)).not.toContain('secret-token')
    expect((await call('GET', '/data-sources')).body[0]).toMatchObject({ tokenStored: true })
    await call('POST', '/data-sources/preview', { text: CONFIG, dataset: 'cn.indices' })
    expect(seen).toEqual(['Bearer secret-token'])
    expect((await call('PUT', '/credentials/my-indices', { token: '' })).status).toBe(400)
    expect(vault.names()).toEqual(['source-my-indices'])
    expect((await call('DELETE', '/data-sources/my-indices')).body).toEqual({ removed: 'my-indices' })
    expect(vault.names()).toEqual([])
    expect((await call('DELETE', '/data-sources/my-indices')).status).toBe(404)
  })

  it('agent 角色一律 403；不是这一族的路径交给别的路由', async () => {
    const custom = createCustomSources({ reserved: [] })
    const route = createDataSourceAdmin(custom, createSourceTokens(undefined))
    const request = { method: 'GET', headers: {} } as IncomingMessage
    expect(await route(request, '/data-sources', 'agent')).toEqual({ status: 403, body: { error: 'forbidden' } })
    expect(await route(request, '/data-sourcesx', 'ui')).toBeNull()
  })
})
