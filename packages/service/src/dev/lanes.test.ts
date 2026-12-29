// SPDX-License-Identifier: AGPL-3.0-only
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createRemoteSource, setReplay } from '@katanaview/market/wire/remote'
import { generateToken } from '../access.ts'
import { createSourceTokens } from '../exchanges/custom/admin.ts'
import { createSourceManagement } from '../exchanges/custom/management.ts'
import { createCustomSources } from '../exchanges/custom/sources.ts'
import { createVenueRegistry } from '../exchanges/custom/venues.ts'
import { createService, type Service } from '../server.ts'
import { createScope, systemClock } from '../sources.ts'
import { closedWith, connectLink, getTicket, goodHeaders, send, upgrade } from '../test-support.ts'
import { createLanes } from './lanes.ts'
import { createMemoryVault } from './memory-vault.ts'
import { simAdapter, simSourceInfo } from './sim-source.ts'

// 测试车道（#324）：一个服务进程，每个用例一条车道（自己的 token、自己手动拨的时钟、自己的回放登记），并行互不干扰。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const ADMIN = generateToken()
const SIM1 = 'SIM1USDT-PERP.SIM'
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
const T1 = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const T2 = T1 + 40 * DAY
const running: Service[] = []

async function start(reserved: readonly string[] = []) {
  const adapters = [simAdapter()]
  const tokens = createSourceTokens(createMemoryVault())
  const venues = createVenueRegistry({ usedBy: (code) => custom.usingVenue(code) })
  const custom = createCustomSources({ reserved, tokenOf: tokens.tokenOf, venues: venues.codes })
  const lanes = createLanes({ adapters, reserved, main: createScope(adapters, systemClock), adminToken: ADMIN })
  const service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.2.3',
    hub: lanes,
    dev: lanes,
    ...createSourceManagement(custom, tokens, venues, systemClock),
  })
  running.push(service)
  return { service, lanes, port: await service.listen() }
}

afterEach(async () => {
  await Promise.all(running.splice(0).map((service) => service.close()))
})

const control = (port: number, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) =>
  send({
    port,
    method,
    path,
    headers: {
      host: `127.0.0.1:${port}`,
      authorization: `Bearer ${ADMIN}`,
      'content-type': 'application/json',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

async function newLane(port: number, now: number) {
  const reply = await control(port, 'POST', '/__test/lanes', { now })
  expect(reply.status).toBe(200)
  return JSON.parse(reply.body) as { lane: string; token: string }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const minuteOf = (time: number) => Math.floor(time / MINUTE) * MINUTE

describe('盘中分钟序列在车道里（#2374 复审）', () => {
  it('按车道自己的钟采样；这条车道的回放钟只读，不补采、看不到后来的行', async () => {
    const at = (clock: string) => Date.parse(`2026-10-22T${clock}+08:00`)
    const { lanes, port } = await start()
    const lane = await newLane(port, at('10:00:05'))
    const scope = lanes.scope(lane.lane)!
    const rows = async (clock: typeof scope.clock) => {
      const source = scope.resolve('sim', clock)!
      const table = await source.query!('cn.intradaySeries', {}, new AbortController().signal)
      return table.rows.map((row) => row.clock)
    }
    scope.resolve('sim', scope.clock)
    await expect.poll(() => rows(scope.clock).catch(() => [])).toEqual(['10:00'])
    await control(port, 'POST', `/__test/lanes/${lane.lane}/clock`, { now: at('10:01:05') })
    await expect.poll(() => rows(scope.clock)).toEqual(['10:00', '10:01'])

    let now = at('10:00:30')
    const replay = { now: () => now, every: () => () => {} }
    expect(await rows(replay)).toEqual(['10:00'])
    now = at('10:05:05')
    expect(await rows(replay)).toEqual(['10:00', '10:01'])
    expect(await rows(scope.clock)).toEqual(['10:00', '10:01'])
  })
})

describe('控制接口的关卡', () => {
  it('只认管理 token：没有、错的、运行的 token 都 401；带 Origin 或 Host 不对 403；没有这条车道 404', async () => {
    const { port } = await start()
    const bare = { host: `127.0.0.1:${port}` }
    expect((await send({ port, method: 'POST', path: '/__test/lanes', headers: bare })).status).toBe(401)
    expect((await control(port, 'POST', '/__test/lanes', {}, { authorization: 'Bearer nope' })).status).toBe(401)
    expect((await control(port, 'POST', '/__test/lanes', {}, { authorization: `Bearer ${TOKEN}` })).status).toBe(401)
    expect((await control(port, 'POST', '/__test/lanes', {}, { origin: ORIGIN })).status).toBe(403)
    expect((await control(port, 'POST', '/__test/lanes', {}, { host: 'localhost' })).status).toBe(403)
    expect((await control(port, 'POST', '/__test/lanes/lane-99/clock', { now: 1 })).status).toBe(404)
    expect((await control(port, 'DELETE', '/__test/lanes/lane-99')).status).toBe(404)
    const lane = await newLane(port, T1)
    expect((await control(port, 'POST', `/__test/lanes/${lane.lane}/clock`, { now: 'x' })).status).toBe(400)
    expect((await control(port, 'POST', '/__test/lanes', { now: 'x' })).status).toBe(400)
  })

  it('车道的 token 不是管理 token，管理 token 也不能当运行 token 换票据', async () => {
    const { port } = await start()
    const lane = await newLane(port, T1)
    expect((await control(port, 'POST', '/__test/lanes', {}, { authorization: `Bearer ${lane.token}` })).status).toBe(
      401,
    )
    const asRun = await send({ port, path: '/ticket', method: 'POST', headers: goodHeaders(port, ORIGIN, ADMIN) })
    expect(asRun.status).toBe(401)
    const withLane = await send({ port, path: '/health', headers: goodHeaders(port, ORIGIN, lane.token) })
    expect(withLane.status).toBe(200)
  })
})

describe('只给 K 线的车道（#970）', () => {
  it('barsOnly 的车道里模拟行情如实写缺逐笔与订单簿，别的车道不受影响；参数不是布尔值 400', async () => {
    const { lanes, port } = await start()
    const plain = await newLane(port, T1)
    const reply = await control(port, 'POST', '/__test/lanes', { now: T1, barsOnly: true })
    expect(reply.status).toBe(200)
    const bars = JSON.parse(reply.body) as { lane: string }
    const capabilities = (lane: string) => lanes.scope(lane)!.sources.list()[0].capabilities
    expect(capabilities(bars.lane).bars?.ok).toBe(true)
    for (const id of ['trades', 'depth', 'depthHistory'] as const) {
      expect(capabilities(bars.lane)[id]?.ok).toBe(false)
      expect(capabilities(plain.lane)[id]?.ok).toBe(true)
    }
    const source = lanes.scope(bars.lane)!.resolve('sim', lanes.scope(bars.lane)!.clock)!
    expect(source.feed?.subscribeDepth).toBeUndefined()
    expect(source.feed?.getTrades).toBeUndefined()
    expect((await control(port, 'POST', '/__test/lanes', { barsOnly: 'yes' })).status).toBe(400)
    expect((await control(port, 'POST', '/__test/lanes', { fullMarket: 'yes' })).status).toBe(400)
  })
})

describe('车道隔离', () => {
  it('两条车道各拨各的时钟，并发取同一个品种，拿到各自那一刻的数据，互不影响', async () => {
    const { port } = await start()
    const [a, b] = [await newLane(port, T1), await newLane(port, T2)]
    const [linkA, linkB] = [await connectLink(port, ORIGIN, a.token), await connectLink(port, ORIGIN, b.token)]
    const [sourceA, sourceB] = [
      createRemoteSource(linkA.core.link, simSourceInfo()),
      createRemoteSource(linkB.core.link, simSourceInfo()),
    ]
    const ask = (source: typeof sourceA) =>
      source.feed!.getBars({ symbol: SIM1, interval: 'M1', limit: 1, signal: new AbortController().signal })
    const [barA, barB] = [(await ask(sourceA))[0], (await ask(sourceB))[0]]
    expect(barA.time).toBe(minuteOf(T1))
    expect(barB.time).toBe(minuteOf(T2))

    // A 订阅实时 K 线；拨 A 的时钟，B 不受影响（B 的最后一根不变，B 的连接上没有新帧）。
    const pushed: number[] = []
    const readyA = new Promise<void>((resolve) => {
      sourceA.feed!.subscribeBars({ symbol: SIM1, interval: 'M1' }, (bar) => {
        pushed.push(bar.time)
        resolve()
      })
    })
    const quietB: number[] = []
    const readyB = new Promise<void>((resolve) => {
      sourceB.feed!.subscribeBars({ symbol: SIM1, interval: 'M1' }, (bar) => {
        quietB.push(bar.time)
        resolve()
      })
    })
    await Promise.all([readyA, readyB])
    expect(pushed.at(-1)).toBe(minuteOf(T1))
    expect(quietB.at(-1)).toBe(minuteOf(T2))
    const before = { a: pushed.length, b: quietB.length }
    expect((await control(port, 'POST', `/__test/lanes/${a.lane}/clock`, { now: T1 + 5 * MINUTE })).status).toBe(200)
    // 设时间的请求回来时，该推的已经写出去了：片刻之内就收到，不用等定时器。
    await wait(30)
    expect(pushed.length).toBeGreaterThan(before.a)
    expect(pushed.at(-1)).toBe(minuteOf(T1 + 5 * MINUTE))
    expect(quietB.length).toBe(before.b)
    expect((await ask(sourceB))[0].time).toBe(minuteOf(T2))
    expect((await ask(sourceA))[0].time).toBe(minuteOf(T1 + 5 * MINUTE))
  })

  it('回放登记也是各车道各一份：A 同步的回放段 B 看不到', async () => {
    const { port } = await start()
    const [a, b] = [await newLane(port, T1), await newLane(port, T1)]
    const [linkA, linkB] = [await connectLink(port, ORIGIN, a.token), await connectLink(port, ORIGIN, b.token)]
    expect(
      await setReplay(linkA.core.link, {
        session: 1,
        rev: 1,
        step: 60_000,
        speed: 1,
        playing: false,
        wall: T1,
        time: T1 - DAY,
      }),
    ).toBe(true)
    const request = { symbol: SIM1, interval: 'M1', limit: 1, signal: new AbortController().signal }
    const replayed = createRemoteSource(linkA.core.link, simSourceInfo(), { replay: 1 })
    expect((await replayed.feed!.getBars(request))[0].time).toBe(minuteOf(T1 - DAY))
    await expect(
      createRemoteSource(linkB.core.link, simSourceInfo(), { replay: 1 }).feed!.getBars(request),
    ).rejects.toMatchObject({ code: 'not_found' })
  })

  it('清理车道：它的连接按 1001 关，token 作废，换不到票据', async () => {
    const { port, lanes } = await start()
    const lane = await newLane(port, T1)
    const { ws } = await connectLink(port, ORIGIN, lane.token)
    const closed = closedWith(ws)
    expect(lanes.count()).toBe(1)
    expect((await control(port, 'DELETE', `/__test/lanes/${lane.lane}`)).status).toBe(200)
    expect((await closed).code).toBe(1001)
    expect(lanes.count()).toBe(0)
    expect(
      (await send({ port, path: '/ticket', method: 'POST', headers: goodHeaders(port, ORIGIN, lane.token) })).status,
    ).toBe(401)
    expect((await control(port, 'POST', `/__test/lanes/${lane.lane}/clock`, { now: T1 })).status).toBe(404)
  })

  it('已经换到票据、车道才被删：升级在握手阶段被拒', async () => {
    const { port } = await start()
    const lane = await newLane(port, T1)
    const ticket = await getTicket(port, ORIGIN, lane.token)
    await control(port, 'DELETE', `/__test/lanes/${lane.lane}`)
    expect(await upgrade({ port, protocols: ['katana.v6', `ticket.${ticket}`] })).toMatchObject({
      opened: false,
      status: 401,
    })
  })
})

const indices = `id: my-indices
name: Indices
auth: { type: bearer }
datasets:
  cn.indices:
    url: https://indices.example.invalid/data
    response_path: data
    field_map: { code: symbol, pct: changePercent }
    formats: { symbol: suffix, changePercent: percent }`

const sourceRequest = (port: number, token: string, method: string, path: string, body?: unknown) =>
  send({
    port,
    method,
    path,
    headers: { ...goodHeaders(port, ORIGIN, token), 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

it('两条车道的配置源各自可写同名配置，保留内置标识，列表和订阅互不可见', async () => {
  const { port, lanes } = await start(['offline-feed'])
  const a = await newLane(port, T1)
  const b = await newLane(port, T2)
  const call = (token: string, method: string, text = indices) =>
    sourceRequest(port, token, method, '/data-sources', method === 'POST' ? { text } : undefined)
  for (const id of ['sim', 'offline-feed']) {
    const refused = await call(a.token, 'POST', indices.replace('my-indices', id))
    expect(refused.status).toBe(422)
    expect(JSON.parse(refused.body)).toMatchObject({ error: 'invalid_config', problems: [{ code: 'reserved_id' }] })
  }
  expect((await call(a.token, 'POST')).status).toBe(200)
  expect(JSON.parse((await call(a.token, 'GET')).body)).toHaveLength(1)
  expect(JSON.parse((await call(b.token, 'GET')).body)).toEqual([])
  const ids = (id: string) =>
    lanes
      .scope(id)!
      .sources.list()
      .map((source) => source.id)
  expect(ids(a.lane)).toContain('my-indices')
  expect(ids(b.lane)).not.toContain('my-indices')
  expect((await call(b.token, 'POST')).status).toBe(200)
})

it('同名配置的密钥只在本车道存取和删除，主范围与另一条车道各自保留', async () => {
  const { port } = await start()
  const a = await newLane(port, T1)
  const b = await newLane(port, T2)
  const scopes = [TOKEN, a.token, b.token]
  const path = '/credentials/my-indices'
  const stored = () =>
    Promise.all(
      scopes.map(async (token) => {
        const list = await sourceRequest(port, token, 'GET', '/data-sources')
        const status = await sourceRequest(port, token, 'GET', path)
        expect(status.status).toBe(200)
        const saved = JSON.parse(list.body)[0].tokenStored
        expect(JSON.parse(status.body).stored).toBe(saved)
        return saved
      }),
    )
  for (const token of scopes) {
    expect((await sourceRequest(port, token, 'POST', '/data-sources', { text: indices })).status).toBe(200)
  }
  const put = (token: string) => sourceRequest(port, token, 'PUT', path, { token: 'test-value' })
  expect((await put(a.token)).status).toBe(200)
  expect(await stored()).toEqual([false, true, false])
  expect((await put(TOKEN)).status).toBe(200)
  expect((await put(b.token)).status).toBe(200)
  expect((await sourceRequest(port, a.token, 'DELETE', path)).status).toBe(200)
  expect(await stored()).toEqual([true, false, true])
})

it('重新检测只列本车道的源，未配密钥的检测结果只记在本车道', async () => {
  const { port } = await start()
  const a = await newLane(port, T1)
  const b = await newLane(port, T2)
  const base = '/custom-sources/probe'
  const path = base + '/my-indices'
  const add = (token: string) => sourceRequest(port, token, 'POST', '/data-sources', { text: indices })
  expect((await add(TOKEN)).status).toBe(200)
  expect((await sourceRequest(port, a.token, 'GET', '/credentials/my-indices')).status).toBe(404)
  expect((await add(a.token)).status).toBe(200)
  const list = await sourceRequest(port, a.token, 'GET', base)
  expect(list.status).toBe(200)
  expect(JSON.parse(list.body)).toMatchObject({ sources: [{ id: 'my-indices' }] })
  expect((await sourceRequest(port, b.token, 'GET', path)).status).toBe(404)
  expect((await add(b.token)).status).toBe(200)
  const checked = await sourceRequest(port, a.token, 'POST', path)
  expect(checked.status).toBe(200)
  expect(JSON.parse(checked.body).checkedAt).toBe(T1)
  expect(JSON.parse((await sourceRequest(port, TOKEN, 'GET', path)).body).checkedAt).toBeNull()
  expect(JSON.parse((await sourceRequest(port, b.token, 'GET', path)).body).checkedAt).toBeNull()
})

describe('装进来的扩展包的运行器（PR #2433，j13 第 1 步）', () => {
  it('装卸运行器只改变本车道的数据源清单，另一条车道收不到变更', async () => {
    const { port, lanes } = await start()
    const lane = await newLane(port, T1)
    const other = await newLane(port, T2)
    const ids = (id = lane.lane) =>
      lanes
        .scope(id)!
        .sources.list()
        .map((info) => info.id)
    expect(ids()).toEqual(['sim'])
    let changed = 0
    const stop = lanes.scope(lane.lane)!.sources.subscribe(() => changed++)
    let otherChanged = 0
    const stopOther = lanes.scope(other.lane)!.sources.subscribe(() => otherChanged++)
    const path = '/__test/lanes/' + lane.lane + '/packs'
    const dir = join(import.meta.dirname, '..', '..', 'example-packs', 'news')
    const installed = await control(port, 'POST', path, { dir })
    expect(installed.status, installed.body).toBe(200)
    expect(ids()).toEqual(['sim', 'ext-news-news'])
    expect(changed).toBe(1)
    expect(ids(other.lane)).toEqual(['sim'])
    expect((await control(port, 'DELETE', path + '/news')).status).toBe(200)
    expect(ids()).toEqual(['sim'])
    expect(changed).toBe(2)
    expect(otherChanged).toBe(0)
    stopOther()
    stop()
  })
})
