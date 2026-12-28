// SPDX-License-Identifier: AGPL-3.0-only
// A 股的能力路由（#1614）：路由存取、没声明的源选不上、生效源报错时回原因不换源、能力声明的 note 写了生效源、复权因子可以来自另一个源、HTTP 管理接口。不连外网。
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Bar } from '@katanaview/market/datafeed'
import { textOf } from '@katanaview/market/wire/message'
import { WireError, type SourceInfo } from '@katanaview/market/wire/protocol'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { generateToken } from '../../access.ts'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { createService, type Service } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { ashareAdapter, ashareInfo } from './index.ts'
import { createAshareRouter, type AshareRouter } from './router.ts'
import { createAshareRoutingAdmin } from './routing-admin.ts'
import {
  ashareProviderSet,
  createRoutingStore,
  routingMatrix,
  type AshareCapabilityId,
  type AshareProvider,
} from './routing.ts'

const clock: ServiceClock = { now: () => 0, every: () => () => {} }
const signal = new AbortController().signal
const bar = (close: number, time = 0): Bar => ({ time, open: close, high: close, low: close, close, volume: 1 })

/** 一个只在内存里的 provider：getBars 回一根收盘价是 close 的柱；calls 记下被问过什么。 */
function stub(
  id: string,
  provides: readonly AshareCapabilityId[],
  close: number,
  extra: Partial<AshareProvider> = {},
): AshareProvider & { calls: string[] } {
  const calls: string[] = []
  return {
    id,
    name: id === 'ashare' ? 'Builtin' : `Source ${id}`,
    provides,
    calls,
    open: () => ({
      feed: {
        getBars: async (request) => {
          calls.push(`bars ${request.interval}`)
          return [bar(close, 86_400_000), bar(close, 2 * 86_400_000)]
        },
        subscribeBars: () => () => {},
      },
      directory: async () => ({
        instruments: [
          { ref: '600519.XSHG', venue: 'XSHG' },
          { ref: 'BTC-USDT@sim', venue: 'sim' },
        ] as never,
        quotes: new Map(),
      }),
      subscribeQuotes: () => () => {},
      factors: async () => [
        { time: 0, factor: 1 },
        { time: 2 * 86_400_000, factor: 2 },
      ],
    }),
    ...extra,
  }
}

const BUILTIN_PROVIDES = ['directory', 'bars.daily', 'bars.minute', 'quotes', 'adjustFactors'] as const

function setup(extras: AshareProvider[] = [], store = createRoutingStore({})) {
  const builtin = stub('ashare', BUILTIN_PROVIDES, 10)
  const router: AshareRouter = createAshareRouter({
    base: ashareInfo(),
    builtin,
    query: async () => {
      throw new WireError('not_found', 'none')
    },
    providers: ashareProviderSet(extras),
    store,
  })
  return { builtin, router, store, source: router.open(clock) }
}

const note = (info: SourceInfo): string => textOf(info.note)
const reasonOf = async (run: () => Promise<unknown>) => {
  try {
    await run()
  } catch (error) {
    if (error instanceof WireError) return error
    throw error
  }
  throw new Error('应该失败')
}

describe('默认路由', () => {
  it('六项能力都指向内置的；note 不加路由；五档内置没有，原因照旧', () => {
    const { router } = setup([stub('mine', ['bars.daily'], 20)])
    const rows = router.routing.matrix()
    expect(rows.map((row) => row.id)).toEqual([
      'directory',
      'bars.daily',
      'adjustFactors',
      'quotes',
      'bars.minute',
      'depth5',
    ])
    expect(rows.every((row) => row.effective === 'ashare')).toBe(true)
    expect(rows.filter((row) => row.usable).map((row) => row.id)).toEqual([
      'directory',
      'bars.daily',
      'adjustFactors',
      'quotes',
      'bars.minute',
    ])
    expect(rows.find((row) => row.id === 'bars.daily')!.candidates.map((item) => item.id)).toEqual(['ashare', 'mine'])
    expect(rows.find((row) => row.id === 'depth5')!.candidates).toEqual([])
    const info = router.info()
    expect(note(info)).toBe(note(ashareInfo()))
    expect(info.capabilities.depth).toEqual(ashareInfo().capabilities.depth)
    expect(info.capabilities.bars).toEqual(ashareInfo().capabilities.bars)
  })
})

describe('选源', () => {
  it('没有这个源、或它没声明这项能力的选不上；声明了但没就绪的也选不上，原因带回来', async () => {
    const down = stub('down', ['bars.daily'], 30, {
      unavailable: () => ({ code: 'not_configured', text: 'folder missing' }),
    })
    const { router } = setup([stub('mine', ['bars.daily'], 20), down])
    expect(await router.routing.select('bars.daily', 'nobody')).toEqual({ ok: false, error: 'unknown_source' })
    expect(await router.routing.select('quotes', 'mine')).toEqual({ ok: false, error: 'not_declared' })
    expect(await router.routing.select('bars.daily', 'down')).toEqual({
      ok: false,
      error: 'not_ready',
      reason: { code: 'not_configured', text: 'folder missing' },
    })
    expect(router.routing.matrix().find((row) => row.id === 'bars.daily')!.effective).toBe('ashare')
    // 候选只列声明了且就绪的，没就绪的进 pending 带原因（界面置灰）。
    const row = router.routing.matrix().find((item) => item.id === 'bars.daily')!
    expect(row.candidates.map((item) => item.id)).toEqual(['ashare', 'mine'])
    expect(row.pending).toEqual([
      { id: 'down', name: 'Source down', reason: { code: 'not_configured', text: 'folder missing' } },
    ])
    expect(await router.routing.select('bars.daily', 'mine')).toEqual({ ok: true })
  })

  it('选定后日K（日、周、月线）转给它，分钟K 还是内置的；note 写「日K ← 源名」，选回默认就没了', async () => {
    const mine = stub('mine', ['bars.daily'], 20)
    const { router, builtin, source } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    const request = { symbol: '600519.XSHG', limit: 10, signal }
    expect((await source.feed!.getBars({ ...request, interval: 'D' }))[0].close).toBe(20)
    expect((await source.feed!.getBars({ ...request, interval: 'W' }))[0].close).toBe(20)
    expect((await source.feed!.getBars({ ...request, interval: 'M5' }))[0].close).toBe(10)
    expect(mine.calls).toEqual(['bars D', 'bars W'])
    expect(builtin.calls).toEqual(['bars M5'])
    expect(note(router.info())).toContain('日K ← Source mine')
    expect(note(router.info())).toContain(note(ashareInfo()))
    await router.routing.select('bars.daily', 'ashare')
    expect(note(router.info())).toBe(note(ashareInfo()))
  })

  it('几项都改了：note 逐项列出', async () => {
    const mine = stub('mine', ['bars.daily', 'quotes'], 20)
    const { router } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    await router.routing.select('quotes', 'mine')
    expect(note(router.info())).toContain('日K ← Source mine、实时行情 ← Source mine')
  })
})

describe('选定的取不到：报原因，不换源', () => {
  it('选定的源没就绪：请求回它给的原因，内置的一次也没被问；能力声明里只剩能用的周期', async () => {
    let ready = true
    const mine = stub('mine', ['bars.daily'], 20, {
      unavailable: () => (ready ? null : { code: 'not_configured', text: 'folder missing' }),
    })
    const { router, builtin, source } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    ready = false
    const error = await reasonOf(() => source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 5, signal }))
    expect(error.reason).toEqual({ code: 'not_configured', text: 'folder missing' })
    expect(builtin.calls).toEqual([])
    const info = router.info()
    expect(info.capabilities.bars).toEqual({
      ok: true,
      intervals: { list: ['M1', 'M5', 'M15', 'M30', 'H1'], synthesized: [] },
      adjust: true,
    })
    expect(router.routing.matrix().find((row) => row.id === 'bars.daily')).toMatchObject({
      effective: 'mine',
      usable: false,
      reason: { code: 'not_configured', text: 'folder missing' },
    })
  })

  it('K 线两类都取不到：bars 写原因（不用 source_unsupported，免得被当成只有表格的源）', async () => {
    let alive = true
    const mine = stub('mine', ['bars.daily', 'bars.minute'], 20, {
      unavailable: () => (alive ? null : { code: 'disconnected', text: 'bridge down' }),
    })
    const { router } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    await router.routing.select('bars.minute', 'mine')
    alive = false
    expect(router.info().capabilities.bars).toEqual({
      ok: false,
      reason: { code: 'disconnected', text: 'bridge down' },
    })
  })

  it('选定的源不在了（配置删了）：路由还指着它，请求回「不在了」，不退回内置', async () => {
    const mine = stub('mine', ['quotes'], 20)
    let present = true
    const providers = {
      list: () => (present ? [mine] : []),
      watch: () => () => {},
    }
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin: stub('ashare', BUILTIN_PROVIDES, 10),
      query: async () => {
        throw new Error('unused')
      },
      providers,
      store: createRoutingStore({}),
    })
    await router.routing.select('quotes', 'mine')
    present = false
    const source = router.open(clock)
    expect(() => source.subscribeQuotes!([], () => {})).toThrow(/mine/)
    expect(router.info().capabilities.quotes).toMatchObject({ ok: false, reason: { code: 'not_configured' } })
    expect(router.routing.matrix().find((row) => row.id === 'quotes')).toMatchObject({
      effective: 'mine',
      effectiveName: 'mine',
      usable: false,
    })
  })

  it('周期不归 A 股、或选定的源只给部分周期：回 unsupported，不转给别人', async () => {
    const mine = stub('mine', ['bars.minute'], 20, { intervals: ['M1', 'M5'] })
    const { router, source, builtin } = setup([mine])
    await router.routing.select('bars.minute', 'mine')
    const request = { symbol: '600519.XSHG', limit: 5, signal }
    expect((await reasonOf(() => source.feed!.getBars({ ...request, interval: 'M15' }))).code).toBe('unsupported')
    expect((await reasonOf(() => source.feed!.getBars({ ...request, interval: 'S30' }))).code).toBe('unsupported')
    expect((await source.feed!.getBars({ ...request, interval: 'M5' }))[0].close).toBe(20)
    expect(builtin.calls).toEqual([])
    expect(router.info().capabilities.bars).toMatchObject({
      intervals: { list: ['M1', 'M5', 'D', 'W', 'MN'] },
    })
  })
})

describe('复权因子可以来自另一个源', () => {
  it('日K 来自 mine（不复权 20），因子来自内置（2025 起 ×2）：前复权按最新因子折算', async () => {
    const mine = stub('mine', ['bars.daily'], 20)
    const { router, source } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    const request = { symbol: '600519.XSHG', interval: 'D', limit: 5, signal }
    // 内置的因子：time 0 起 1，两天后起 2；mine 的两根柱在 1 天、2 天。
    const forward = await source.feed!.getBars({ ...request, adjust: 'forward' })
    expect(forward.map((item) => item.close)).toEqual([10, 20])
    const backward = await source.feed!.getBars({ ...request, adjust: 'backward' })
    expect(backward.map((item) => item.close)).toEqual([20, 40])
    // 因子路由到没有因子的源之前，复权的声明跟着它变：选定的因子源没就绪，bars 不再声明 adjust。
    expect(router.info().capabilities.bars?.adjust).toBe(true)
  })

  it('因子的源没就绪：复权取不到，原因是它的；能力声明不再写 adjust', async () => {
    let ready = true
    const factors = stub('factors', ['adjustFactors'], 0, {
      unavailable: () => (ready ? null : { code: 'error', text: 'no factors' }),
    })
    const { router, source } = setup([factors])
    await router.routing.select('adjustFactors', 'factors')
    ready = false
    expect(router.info().capabilities.bars?.adjust).toBe(false)
    const error = await reasonOf(() =>
      source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 5, signal, adjust: 'forward' }),
    )
    expect(error.reason).toEqual({ code: 'error', text: 'no factors' })
    // 不复权照旧能取。
    expect((await source.feed!.getBars({ symbol: '600519.XSHG', interval: 'D', limit: 5, signal }))[0].close).toBe(10)
  })
})

describe('目录与行情', () => {
  it('目录指到 mine：只留 A 股交易所的品种', async () => {
    const mine = stub('mine', ['directory'], 20)
    const { router, source } = setup([mine])
    await router.routing.select('directory', 'mine')
    const { instruments } = await source.directory!()
    expect(instruments.map((item) => item.venue)).toEqual(['XSHG'])
  })

  it('五档：声明了五档的源能选，选上以后 depth 能力是 ok；它没就绪时 depth 写原因', async () => {
    let ready = true
    const mine = stub('mine', ['depth5'], 20, {
      unavailable: () => (ready ? null : { code: 'disconnected', text: 'off' }),
    })
    const { router } = setup([mine])
    expect(await router.routing.select('depth5', 'mine')).toEqual({ ok: true })
    expect(router.info().capabilities.depth).toEqual({ ok: true })
    ready = false
    expect(router.info().capabilities.depth).toEqual({ ok: false, reason: { code: 'disconnected', text: 'off' } })
  })

  it('恢复默认永远选得上，哪怕内置没有这项能力：选回内置，那一行回到「内置没有五档」', async () => {
    const mine = stub('mine', ['depth5'], 20)
    const { router } = setup([mine])
    await router.routing.select('depth5', 'mine')
    expect(router.routing.matrix().find((row) => row.id === 'depth5')).toMatchObject({
      default: 'ashare',
      defaultName: 'Builtin',
      effective: 'mine',
      usable: true,
    })
    expect(await router.routing.select('depth5', 'ashare')).toEqual({ ok: true })
    expect(router.routing.matrix().find((row) => row.id === 'depth5')).toMatchObject({
      effective: 'ashare',
      usable: false,
      reason: { code: 'source_unsupported' },
    })
    expect(router.info().capabilities.depth).toEqual(ashareInfo().capabilities.depth)
  })

  it('封板盘口的批量五档（#2768）：跟着 depth5 的路由走；生效源只能逐只订阅时照实写原因，不换源', async () => {
    const quote = { time: 1, last: 11, prevClose: 10, halted: false, bids: [{ price: 11, qty: 100 }], asks: [] }
    const batching = stub('batching', ['depth5'], 20, {
      open: () => ({ depthBatch: async (refs) => new Map(refs.map((ref) => [ref, quote])) }),
    })
    const single = stub('single', ['depth5'], 30)
    const { router } = setup([batching, single])
    // 测试里的内置桩没声明五档：原因是「不提供」。
    expect(router.sealDepth(clock)).toMatchObject({ ok: false, unsupported: true })
    await router.routing.select('depth5', 'batching')
    const ok = router.sealDepth(clock)
    expect(ok.ok).toBe(true)
    if (ok.ok) expect((await ok.batch(['600001.XSHG'], signal)).get('600001.XSHG')).toEqual(quote)
    await router.routing.select('depth5', 'single')
    const no = router.sealDepth(clock)
    expect(no).toMatchObject({ ok: false, unsupported: true, reason: { code: 'source_unsupported' } })
  })

  it('路由变了、provider 的就绪变了，都会通知 watch', async () => {
    const listeners: (() => void)[] = []
    const mine = stub('mine', ['bars.daily'], 20, {
      watch: (listener) => {
        listeners.push(listener)
        return () => void listeners.splice(listeners.indexOf(listener), 1)
      },
    })
    const { router } = setup([mine])
    let count = 0
    const stop = router.watch!(() => count++)
    await router.routing.select('bars.daily', 'mine')
    expect(count).toBe(1)
    for (const listener of listeners) listener()
    expect(count).toBe(2)
    stop()
    expect(listeners).toEqual([])
  })
})

describe('路由存取', () => {
  let folder: string | undefined
  afterEach(async () => {
    if (folder) await rm(folder, { recursive: true, force: true })
    folder = undefined
  })

  it('存在数据目录的 ashare/routing.json，只存和默认不同的；重开还在；选回默认就删掉那一项', async () => {
    folder = await mkdtemp(join(tmpdir(), 'katana-routing-'))
    const store = createRoutingStore({ dataDir: folder })
    expect(store.choices()).toEqual({})
    await store.set('bars.daily', 'tdx-local')
    await store.set('quotes', 'mine')
    expect(JSON.parse(await readFile(join(folder, 'ashare', 'routing.json'), 'utf8'))).toEqual({
      'bars.daily': 'tdx-local',
      quotes: 'mine',
    })
    expect(createRoutingStore({ dataDir: folder }).choices()).toEqual({ 'bars.daily': 'tdx-local', quotes: 'mine' })
    await store.set('quotes', 'ashare')
    expect(createRoutingStore({ dataDir: folder }).choices()).toEqual({ 'bars.daily': 'tdx-local' })
  })

  it('文件坏了、或有认不得的键：当没有 / 丢掉，记一条日志，不抛', async () => {
    folder = await mkdtemp(join(tmpdir(), 'katana-routing-'))
    await writeFile(join(folder, 'x'), '')
    const logs: string[] = []
    const { mkdir } = await import('node:fs/promises')
    await mkdir(join(folder, 'ashare'))
    await writeFile(join(folder, 'ashare', 'routing.json'), '{oops')
    expect(createRoutingStore({ dataDir: folder, log: (message) => logs.push(message) }).choices()).toEqual({})
    expect(logs).toHaveLength(1)
    await writeFile(
      join(folder, 'ashare', 'routing.json'),
      JSON.stringify({ 'bars.daily': 'a', weekly: 'b', quotes: 3 }),
    )
    expect(createRoutingStore({ dataDir: folder }).choices()).toEqual({ 'bars.daily': 'a' })
  })

  it('没有数据目录只在内存里', async () => {
    const store = createRoutingStore({})
    await store.set('bars.daily', 'mine')
    expect(store.choices()).toEqual({ 'bars.daily': 'mine' })
    expect(routingMatrix([stub('ashare', BUILTIN_PROVIDES, 1)], store.choices())[1].effective).toBe('mine')
  })
})

describe('HTTP：/ashare/routing', () => {
  const ORIGIN = 'katana://app'
  const TOKEN = generateToken()
  let service: Service | null = null
  afterEach(async () => {
    await service?.close()
    service = null
  })

  async function start() {
    const { router } = setup([
      stub('mine', ['bars.daily'], 20),
      stub('down', ['quotes'], 5, { unavailable: () => ({ code: 'error', text: 'x' }) }),
    ])
    service = createService({
      token: TOKEN,
      allowedOrigins: [ORIGIN],
      version: '1.0.0',
      ashareRouting: createAshareRoutingAdmin(router.routing),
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
      return { status: reply.status, body: JSON.parse(reply.body) as Record<string, unknown> }
    }
    return { call, router }
  }

  it('GET 回矩阵；PUT 选源：改完回新矩阵，note 跟着变；没声明 / 没就绪 / 没有这个源 422，能力不认识 404', async () => {
    const { call, router } = await start()
    const first = await call('GET', '/ashare/routing')
    expect(first.status).toBe(200)
    const rows = first.body.capabilities as { id: string; effective: string; usable: boolean }[]
    expect(rows.map((row) => row.id)).toEqual([
      'directory',
      'bars.daily',
      'adjustFactors',
      'quotes',
      'bars.minute',
      'depth5',
    ])
    const picked = await call('PUT', '/ashare/routing/bars.daily', { source: 'mine' })
    expect(picked.status).toBe(200)
    expect(
      (picked.body.capabilities as { id: string; effective: string }[]).find((row) => row.id === 'bars.daily')!
        .effective,
    ).toBe('mine')
    expect(note(router.info())).toContain('日K ← Source mine')
    expect((await call('PUT', '/ashare/routing/quotes', { source: 'mine' })).body.error).toBe('not_declared')
    const notReady = await call('PUT', '/ashare/routing/quotes', { source: 'down' })
    expect(notReady.status).toBe(422)
    expect(notReady.body).toMatchObject({ error: 'not_ready', reason: { code: 'error', text: 'x' } })
    expect((await call('PUT', '/ashare/routing/quotes', { source: 'nobody' })).body.error).toBe('unknown_source')
    expect((await call('PUT', '/ashare/routing/weekly', { source: 'mine' })).status).toBe(404)
    expect((await call('PUT', '/ashare/routing/quotes', {})).status).toBe(400)
    expect((await call('GET', '/ashare/routing/quotes')).status).toBe(405)
  })

  it('agent 角色一律 403；不是这一族的路径交给别的路由', async () => {
    const { router } = setup()
    const route = createAshareRoutingAdmin(router.routing)
    const request = { method: 'GET', headers: {} } as IncomingMessage
    expect(await route(request, '/ashare/routing', 'agent')).toEqual({ status: 403, body: { error: 'forbidden' } })
    expect(await route(request, '/ashare/routingx', 'ui')).toBeNull()
  })
})

describe('内置公开数据的限速快照（#3002）', () => {
  it('每家上游一个请求口：rpm 由最小间隔推出，K 线记在腾讯与东方财富 push2，几个数据集共用一个口', () => {
    const limiters = ashareAdapter({ fetch: undefined }).rate()
    const byName = new Map(limiters.map((item) => [item.upstream, item]))
    expect(byName.get('腾讯行情')).toMatchObject({ source: 'ashare', rpm: 400, queued: 0, cooling: null })
    expect(byName.get('腾讯行情')?.datasets).toEqual(expect.arrayContaining(['ohlcv-1d', 'cn.snapshot', 'cn.indices']))
    expect(byName.get('东方财富行情（push2）')?.datasets).toContain('ohlcv-1d')
    expect(byName.get('东方财富数据中心')).toMatchObject({ rpm: 50 })
    expect(byName.get('新浪财经')).toMatchObject({ rpm: 12 })
    expect(new Set(limiters.map((item) => item.id)).size).toBe(limiters.length)
  })

  it('只登记真去问的上游：板块行情是腾讯板块排行，涨跌分布不经东方财富 push2', () => {
    const limiters = ashareAdapter({ fetch: undefined }).rate()
    const portsOf = (dataset: string) =>
      limiters.filter((item) => item.datasets.includes(dataset)).map((item) => item.upstream)
    expect(portsOf('cn.boards')).toEqual(['腾讯板块排行'])
    expect(portsOf('cn.breadth')).toEqual(['东方财富行情（push2delay）', '东方财富涨停池（push2ex）'])
    expect(portsOf('cn.news')).toEqual(['金十快讯', '财联社电报', '东方财富快讯'])
  })

  // 盘中与收盘后各走一遍（取的分支不一样）。每个数据集单开一个适配器，缓存不串；排队慢的不用等完，进了队就看得见。
  it.each([
    ['盘中', Date.parse('2026-10-23T02:00:00Z')],
    ['收盘后', Date.parse('2026-10-23T07:30:00Z')],
  ])(
    '%s逐个数据集对假上游取一次：发出或排队的口都登记过这张表，发出的请求都记在某个口上',
    async (_name, at) => {
      const fake = await startFakeAshare({ now: () => at })
      const aborted = new AbortController()
      try {
        const wrong = await Promise.all(
          (ashareInfo().datasets ?? []).map(async ({ id }) => {
            let fetched = 0
            const adapter = ashareAdapter({
              endpoints: fake.endpoints,
              now: () => at,
              fetch: (input, init) => {
                fetched += 1
                return fetch(input, init)
              },
            })
            const source = adapter.open({ now: () => at, every: () => () => {} })
            const params = [{}, { type: 'concept' }, { list: 'popularity' }, { symbol: '600519.XSHG' }, { days: '5' }]
            const attempt = async () => {
              for (const given of params) {
                try {
                  return await source.query!(id, given, aborted.signal)
                } catch (error) {
                  if (!(error instanceof WireError && error.code === 'invalid_request')) return
                }
              }
            }
            await Promise.race([attempt(), new Promise((resolve) => setTimeout(resolve, 3000))])
            const ports = adapter.rate()
            const unlisted = ports
              .filter((item) => (item.minute.sent > 0 || item.queued > 0) && !item.datasets.includes(id))
              .map((item) => item.upstream)
            const sent = ports.reduce((total, item) => total + item.minute.sent, 0)
            return unlisted.length > 0 || sent !== fetched ? { id, unlisted, sent, fetched } : null
          }),
        )
        expect(wrong.filter((item) => item !== null)).toEqual([])
      } finally {
        aborted.abort()
        await fake.close()
      }
    },
    30_000,
  )
})

it('转发实时报价断流和恢复，不让旧价挂在自选', async () => {
  const mine = stub('my-feed', ['quotes'], 1, {
    open: () => ({
      subscribeQuotes: (_refs, _quotes, status) => {
        status?.(false)
        status?.(true)
        return () => {}
      },
    }),
  })
  const { router, source } = setup([mine])
  await router.routing.select('quotes', 'my-feed')
  const states: boolean[] = []
  const stop = source.subscribeQuotes!(
    ['600519.XSHG'],
    () => {},
    (up) => states.push(up),
  )
  stop()
  expect(states).toEqual([false, true])
})
