// SPDX-License-Identifier: AGPL-3.0-only
// 用户登记场所（#2258 第 4 步）：登记表自己（形状、不许和内置同名、落盘与读回、有源在用不能删），
// 以及经管理接口走一遍：登记场所 → 新加一个挂在它上面的源（准入用请求里带的 token）→ 图表取得到 → 删场所被拒 → 删源后能删。
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../../access.ts'
import { createMemoryVault } from '../../dev/memory-vault.ts'
import { createService, type Service } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { adapterSet, createScope } from '../../sources.ts'
import { createDataSourceAdmin, createSourceTokens } from './admin.ts'
import { DEMO_YAML, FIRST_BAR, MINUTE, createFakeExchange } from './exchange-fixture.ts'
import { createCustomSources } from './sources.ts'
import { createVenueRegistry } from './venues.ts'

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const NOW = FIRST_BAR + 3 * 60 * MINUTE
const DEMO_VENUE = { code: 'DEMOEX', name: 'Demo exchange', timezone: 'UTC' }

const dirs: string[] = []
let service: Service | null = null
afterEach(async () => {
  await service?.close()
  service = null
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })))
})
const tempDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'katana-venues-'))
  dirs.push(dir)
  return dir
}

describe('场所登记表', () => {
  it('形状不对、和内置场所同名、时区不认识：拒绝并写明哪一项', async () => {
    const registry = createVenueRegistry()
    const problems = async (value: unknown) => {
      const result = await registry.save(value)
      return result.ok ? [] : result.problems.map((problem) => `${problem.path.join('.')}:${problem.code}`)
    }
    expect(await problems({ code: 'demo', name: 'x' })).toEqual(['code:invalid'])
    expect(await problems({ code: 'OKX', name: 'x' })).toEqual(['code:builtin'])
    expect(await problems({ code: 'XSHG', name: 'x' })).toEqual(['code:builtin'])
    expect(await problems({ code: 'DEMOEX', name: 'x', timezone: 'Mars/Base' })).toEqual(['timezone:invalid'])
    expect(await problems({ code: 'DEMOEX', name: 'x', mic: 'abc' })).toEqual(['mic:invalid'])
    expect(await problems({ code: 'DEMOEX', name: 'x', extra: 1 })).toHaveLength(1)
    expect(registry.codes()).toEqual([])
  })

  it('存盘、重启读回；有源在用就不让删，回源的 id；没有的回 null', async () => {
    const dataDir = await tempDir()
    let users: string[] = []
    const registry = createVenueRegistry({ dataDir, usedBy: () => users })
    expect((await registry.save({ ...DEMO_VENUE, mic: 'XDEM' })).ok).toBe(true)
    const again = createVenueRegistry({ dataDir })
    await again.load()
    expect(again.list()).toEqual([{ ...DEMO_VENUE, mic: 'XDEM' }])
    users = ['demo-ex']
    expect(await registry.remove('DEMOEX')).toEqual({ removed: false, usedBy: ['demo-ex'] })
    expect(registry.has('DEMOEX')).toBe(true)
    users = []
    expect(await registry.remove('DEMOEX')).toEqual({ removed: true })
    expect(await registry.remove('DEMOEX')).toBeNull()
    const reloaded = createVenueRegistry({ dataDir })
    await reloaded.load()
    expect(reloaded.list()).toEqual([])
  })
})

describe('经管理接口：先登记场所，再挂源', () => {
  async function start() {
    const venues = createVenueRegistry({ usedBy: (code) => custom.usingVenue(code) })
    const exchange = createFakeExchange({ now: () => NOW })
    const tokens = createSourceTokens(createMemoryVault())
    const custom = createCustomSources({
      reserved: [],
      tokenOf: tokens.tokenOf,
      venues: venues.codes,
      fetch: exchange.fetch,
      now: () => NOW,
    })
    service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1.0.0',
      dataSources: createDataSourceAdmin(custom, tokens, { fetch: exchange.fetch, now: () => NOW, venues }),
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
    return { call, custom, venues }
  }

  it('没登记场所：源存不上（unknown_venue）；登记后存得上，列表带 venue、每个 schema、准入结果', async () => {
    const { call } = await start()
    const refused = await call('POST', '/data-sources', { text: DEMO_YAML })
    expect(refused.status).toBe(422)
    expect(refused.body.problems).toEqual([{ path: ['venue'], code: 'unknown_venue', detail: 'DEMOEX' }])
    expect((await call('POST', '/data-sources/venues', DEMO_VENUE)).status).toBe(200)
    expect((await call('POST', '/data-sources/venues', DEMO_VENUE)).status).toBe(409)
    const saved = await call('POST', '/data-sources', { text: DEMO_YAML })
    expect(saved.status).toBe(200)
    expect(saved.body).toMatchObject({
      id: 'demo-ex',
      venue: 'DEMOEX',
      schemas: [{ schema: 'ohlcv-1m', history: true, poll: 5 }],
      admission: { ok: true, schemas: [{ mode: 'history' }, { mode: 'live' }] },
    })
    expect((await call('GET', '/data-sources/venues')).body).toEqual([DEMO_VENUE])
  })

  it('场所有源在用就删不掉（409 带源的 id）；源删了再删；场所的 PUT 路径与请求体的 code 要一致', async () => {
    const { call } = await start()
    await call('POST', '/data-sources/venues', DEMO_VENUE)
    await call('POST', '/data-sources', { text: DEMO_YAML })
    const blocked = await call('DELETE', '/data-sources/venues/DEMOEX')
    expect(blocked.status).toBe(409)
    expect(blocked.body).toEqual({ error: 'in_use', usedBy: ['demo-ex'] })
    expect((await call('PUT', '/data-sources/venues/OTHERX', DEMO_VENUE)).status).toBe(400)
    expect((await call('PUT', '/data-sources/venues/DEMOEX', { ...DEMO_VENUE, name: 'Renamed' })).status).toBe(200)
    expect((await call('DELETE', '/data-sources/demo-ex')).status).toBe(200)
    expect((await call('DELETE', '/data-sources/venues/DEMOEX')).status).toBe(200)
    expect((await call('DELETE', '/data-sources/venues/DEMOEX')).status).toBe(404)
  })

  it('连接的 id 不能叫 venues 或 preview（管理接口的路径占了）', async () => {
    const { call } = await start()
    await call('POST', '/data-sources/venues', DEMO_VENUE)
    for (const id of ['venues', 'preview']) {
      const refused = await call('POST', '/data-sources', { text: DEMO_YAML.replace('id: demo-ex', `id: ${id}`) })
      expect(refused.status).toBe(422)
      expect(refused.body.problems).toEqual([{ path: ['id'], code: 'reserved_id', detail: id }])
    }
  })

  it('登记的场所上的源，在服务的范围里取得到品种目录与 K 线', async () => {
    const { custom, venues } = await start()
    await venues.save(DEMO_VENUE)
    expect((await custom.save(DEMO_YAML)).ok).toBe(true)
    const clock = { now: () => NOW, every: () => () => {} }
    const source = createScope(adapterSet([], custom), clock).resolve('demo-ex', clock)!
    expect((await source.directory!()).instruments.map((instrument) => instrument.ref)).toEqual(['BTCUSDT.DEMOEX'])
    const bars = await source.feed!.getBars({
      symbol: 'BTCUSDT.DEMOEX',
      interval: 'M1',
      limit: 5,
      signal: new AbortController().signal,
    })
    expect(bars).toHaveLength(5)
  })
})
