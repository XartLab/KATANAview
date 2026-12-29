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
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { generateToken } from '../../access.ts'
import { startFakeAshare } from '../../dev/fake-ashare.ts'
import { createService, type Service } from '../../server.ts'
import { goodHeaders, send } from '../../test-support.ts'
import { createDepth } from './depth.ts'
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
  it('七项能力都指向内置的；note 不加路由；五档、财务这个内置桩没有，原因照旧', () => {
    const { router } = setup([stub('mine', ['bars.daily'], 20)])
    const rows = router.routing.matrix()
    expect(rows.map((row) => row.id)).toEqual([
      'directory',
      'bars.daily',
      'adjustFactors',
      'quotes',
      'bars.minute',
      'depth5',
      'financials',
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

describe('没手动选过的：自动换源', () => {
  const down = new WireError('source_error', 'down', { code: 'error', text: 'down' })
  function feedOf(bars: () => Promise<Bar[]>): AshareProvider['open'] {
    return () => ({ feed: { getBars: bars, subscribeBars: () => () => {} } })
  }
  const request = { symbol: '600519.XSHG', interval: 'D', limit: 10, signal }

  it('默认的没取到：同一次就给下一家的；矩阵写明现在用谁、为什么；默认的好了换回', async () => {
    let time = 0
    let broken = false
    const builtin = stub('ashare', BUILTIN_PROVIDES, 10, {
      open: feedOf(async () => {
        if (broken) throw down
        return [bar(10, 86_400_000), bar(10, 2 * 86_400_000)]
      }),
    })
    const spare = stub('spare', ['bars.daily'], 10, { auto: true })
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async () => ({ rows: [] }) as never,
      providers: ashareProviderSet([spare]),
      store: createRoutingStore({}),
      clock: { now: () => time, every: () => () => {} },
    })
    const { feed } = router.open(clock)
    const daily = () => router.routing.matrix().find((row) => row.id === 'bars.daily')!
    await feed!.getBars(request)
    expect(spare.calls).toEqual([])
    broken = true
    for (let i = 0; i < 3; i++) expect(await feed!.getBars(request)).toHaveLength(2)
    expect(daily()).toMatchObject({
      effective: 'spare',
      auto: { using: 'Source spare', why: 'switched', retryAt: 60_000 },
    })
    broken = false
    time = 60_000
    await feed!.getBars(request)
    expect(daily()).toMatchObject({ effective: 'ashare', auto: { why: 'preferred', lastOkAt: 60_000 } })
  })

  it('这一家没有的周期：不问它，也不算它没取到', async () => {
    const asked: string[] = []
    const builtin = stub('ashare', BUILTIN_PROVIDES, 10, {
      open: () => ({
        feed: {
          getBars: async ({ interval }) => {
            asked.push(interval)
            return [bar(10, 86_400_000), bar(10, 2 * 86_400_000)]
          },
          subscribeBars: () => () => {},
        },
      }),
      intervals: ['D'],
    })
    const spare = stub('spare', ['bars.daily'], 10, { auto: true, intervals: ['D', 'W'] })
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async () => ({ rows: [] }) as never,
      providers: ashareProviderSet([spare]),
      store: createRoutingStore({}),
      clock: { now: () => 0, every: () => () => {} },
    })
    const { feed } = router.open(clock)
    for (let i = 0; i < 4; i++) await feed!.getBars({ ...request, interval: 'W' })
    expect(asked).toEqual([])
    expect(router.routing.matrix().find((row) => row.id === 'bars.daily')!.effective).toBe('ashare')
  })

  it('备用的价格口径对不上（复权过的）：不换，报默认那家的原因', async () => {
    let broken = false
    const builtin = stub('ashare', BUILTIN_PROVIDES, 10, {
      open: feedOf(async () => {
        if (broken) throw down
        return [bar(10, 86_400_000), bar(10, 2 * 86_400_000)]
      }),
    })
    const adjusted = stub('adjusted', ['bars.daily'], 9.7, { auto: true })
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async () => ({ rows: [] }) as never,
      providers: ashareProviderSet([adjusted]),
      store: createRoutingStore({}),
    })
    const { feed } = router.open(clock)
    await feed!.getBars(request)
    broken = true
    await expect(feed!.getBars(request)).rejects.toThrow('down')
    expect(adjusted.calls.length).toBeGreaterThan(0)
  })

  it('全断了：断开的话里写明数据停在什么时候；恢复了报恢复', async () => {
    let push: (live: boolean, message?: string) => void = () => {}
    let quote: () => void = () => {}
    const builtin = stub('ashare', BUILTIN_PROVIDES, 10, {
      open: () => ({
        subscribeQuotes: (_refs, onQuotes, onStatus) => {
          push = (live, message) => onStatus?.(live, message)
          quote = () => onQuotes(new Map())
          return () => {}
        },
      }),
    })
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async () => ({ rows: [] }) as never,
      store: createRoutingStore({}),
    })
    const status = vi.fn()
    const at = Date.parse('2026-12-29T06:57:00Z')
    router.open({ now: () => at, every: () => () => {} }).subscribeQuotes!(['600519.XSHG'], () => {}, status)
    push(false, 'down')
    expect(textOf(status.mock.lastCall![1])).toBe('down；会自动重试')
    quote()
    push(false, 'down')
    expect(textOf(status.mock.lastCall![1])).toBe('down；数据停在 12-29 14:57:00，会自动重试')
    push(true)
    expect(status.mock.lastCall![0]).toBe(true)
    expect(router.routing.matrix().find((row) => row.id === 'quotes')!.auto!.why).toBe('preferred')
  })

  it('手动选定的断了照旧报原因，一次也不问别家；没声明能自动用的（模拟行情）不会被自动选上', async () => {
    const mine = stub('mine', ['bars.daily'], 20, {
      open: feedOf(async () => {
        throw down
      }),
    })
    const { builtin, router, source } = setup([mine])
    await router.routing.select('bars.daily', 'mine')
    await expect(source.feed!.getBars(request)).rejects.toThrow('down')
    expect(builtin.calls).toEqual([])
    expect(router.routing.matrix().find((row) => row.id === 'bars.daily')!.auto).toBeUndefined()

    const sim = stub('sim', ['bars.daily'], 20)
    const other = createAshareRouter({
      base: ashareInfo(),
      builtin: stub('ashare', BUILTIN_PROVIDES, 10, {
        open: feedOf(async () => {
          throw down
        }),
      }),
      query: async () => ({ rows: [] }) as never,
      providers: ashareProviderSet([sim]),
      store: createRoutingStore({}),
    })
    await expect(other.open(clock).feed!.getBars(request)).rejects.toThrow('down')
    expect(sim.calls).toEqual([])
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

describe('财务报表（#3021）', () => {
  const table = (id: string) => ({ dataset: 'cn.financials', rows: [{ symbol: '600519.XSHG', from: id }] }) as never
  /** 只给财务的 provider：financials 回一张标了来源的表；calls 记下被问过什么。 */
  function financial(id: string, extra: Partial<AshareProvider> = {}) {
    const calls: unknown[] = []
    const provider: AshareProvider = {
      id,
      name: `Source ${id}`,
      provides: ['financials'],
      open: () => ({
        financials: async (params) => {
          calls.push(params)
          return table(id)
        },
      }),
      ...extra,
    }
    return { provider, calls }
  }
  function setupFinancials(extras: AshareProvider[]) {
    const builtinCalls: unknown[] = []
    const builtin = stub('ashare', [...BUILTIN_PROVIDES, 'financials'], 10, {
      upstream: { financials: 'Eastmoney F10' },
    })
    const opened = builtin.open
    builtin.open = (c) => ({
      ...opened(c),
      financials: async (params) => {
        builtinCalls.push(params)
        return table('ashare')
      },
    })
    const datasets: string[] = []
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async (dataset) => {
        datasets.push(dataset)
        return { dataset, rows: [] } as never
      },
      providers: ashareProviderSet(extras),
      store: createRoutingStore({}),
    })
    return { router, builtinCalls, datasets, source: router.open(clock) }
  }

  it('默认取内置的；矩阵里这一行写内置背后的上游；别的数据集照旧给内置的 query，不跟路由走', async () => {
    const mine = financial('mine')
    const { router, source, builtinCalls, datasets } = setupFinancials([mine.provider])
    const row = router.routing.matrix().find((item) => item.id === 'financials')!
    expect(row).toMatchObject({ effective: 'ashare', usable: true, effectiveUpstream: 'Eastmoney F10' })
    expect(row.candidates.map((item) => item.id)).toEqual(['ashare', 'mine'])
    const got = await source.query!('cn.financials', { symbol: '600519.XSHG' }, signal)
    expect(got.rows[0]).toMatchObject({ from: 'ashare' })
    expect(builtinCalls).toEqual([{ symbol: '600519.XSHG' }])
    await source.query!('cn.dragonTiger', {}, signal)
    expect(datasets).toEqual(['cn.dragonTiger'])
    expect(mine.calls).toEqual([])
  })

  it('选 mine 取 mine：内置的一次也没被问，note 写「财务报表 ← Source mine」', async () => {
    const mine = financial('mine')
    const { router, source, builtinCalls } = setupFinancials([mine.provider])
    expect(await router.routing.select('financials', 'mine')).toEqual({ ok: true })
    const got = await source.query!('cn.financials', { symbol: '000001.XSHE' }, signal)
    expect(got.rows[0]).toMatchObject({ from: 'mine' })
    expect(mine.calls).toEqual([{ symbol: '000001.XSHE' }])
    expect(builtinCalls).toEqual([])
    expect(note(router.info())).toContain('财务报表 ← Source mine')
  })

  it('选定的没就绪：报它的原因，不退回内置；矩阵里 usable 为假、最近一次取数记下没成与原因', async () => {
    let ready = true
    const mine = financial('mine', {
      unavailable: () => (ready ? null : { code: 'not_configured', text: 'token missing' }),
    })
    const { router, source, builtinCalls } = setupFinancials([mine.provider])
    await router.routing.select('financials', 'mine')
    ready = false
    const error = await reasonOf(() => source.query!('cn.financials', { symbol: '600519.XSHG' }, signal))
    expect(error.reason).toEqual({ code: 'not_configured', text: 'token missing' })
    expect(builtinCalls).toEqual([])
    expect(mine.calls).toEqual([])
    expect(router.routing.matrix().find((item) => item.id === 'financials')).toMatchObject({
      effective: 'mine',
      usable: false,
      reason: { code: 'not_configured', text: 'token missing' },
      lastFetch: { source: 'mine', ok: false, error: 'token missing' },
    })
  })

  it('选定的取数抛错：错误原样传出去，不换源；成了以后最近一次改记成', async () => {
    let fail = true
    const flaky: AshareProvider = {
      id: 'flaky',
      name: 'Flaky',
      provides: ['financials'],
      open: () => ({
        financials: async () => {
          if (fail) throw new WireError('source_error', 'upstream 503')
          return table('flaky')
        },
      }),
    }
    const { router, source, builtinCalls } = setupFinancials([flaky])
    await router.routing.select('financials', 'flaky')
    expect((await reasonOf(() => source.query!('cn.financials', { symbol: '600519.XSHG' }, signal))).message).toBe(
      'upstream 503',
    )
    expect(builtinCalls).toEqual([])
    expect(router.routing.matrix().find((item) => item.id === 'financials')!.lastFetch).toEqual({
      source: 'flaky',
      at: 0,
      ok: false,
      error: 'upstream 503',
    })
    fail = false
    await source.query!('cn.financials', { symbol: '600519.XSHG' }, signal)
    expect(router.routing.matrix().find((item) => item.id === 'financials')!.lastFetch).toEqual({
      source: 'flaky',
      at: 0,
      ok: true,
    })
  })

  it('请求进行中换了源：最近一次记在发起时的源名下，不记到新选的源（Codex P2，#3024）', async () => {
    let release: () => void = () => {}
    const slow: AshareProvider = {
      id: 'slow',
      name: 'Slow',
      provides: ['financials'],
      open: () => ({
        financials: () =>
          new Promise((resolve, reject) => {
            release = () => reject(new WireError('source_error', 'slow 503'))
          }),
      }),
    }
    const { router, source } = setupFinancials([slow])
    await router.routing.select('financials', 'slow')
    const pending = source.query!('cn.financials', { symbol: '600519.XSHG' }, signal).catch(() => null)
    await router.routing.select('financials', 'ashare')
    release()
    await pending
    expect(router.routing.matrix().find((item) => item.id === 'financials')!.lastFetch).toEqual({
      source: 'slow',
      at: 0,
      ok: false,
      error: 'slow 503',
    })
  })

  it('五档订阅建立后换了源：后来的推送仍记在订阅时的源名下', async () => {
    let push: (levels: number) => void = () => {}
    const depthSource = (id: string): AshareProvider => ({
      id,
      name: id,
      provides: ['depth5'],
      open: () => ({
        feed: {
          getBars: async () => [],
          subscribeBars: () => () => {},
          subscribeDepth: (_request, onDepth) => {
            push = (levels) => onDepth({ bids: Array(levels).fill([1, 1]), asks: [] } as never)
            return () => {}
          },
        },
      }),
    })
    const { router, source } = setupFinancials([depthSource('book-a'), depthSource('book-b')])
    await router.routing.select('depth5', 'book-a')
    source.feed!.subscribeDepth!({ symbol: '600519.XSHG' }, () => {})
    await router.routing.select('depth5', 'book-b')
    push(5)
    expect(router.routing.matrix().find((item) => item.id === 'depth5')!.lastFetch).toMatchObject({
      source: 'book-a',
      ok: true,
    })
  })

  it('没声明财务的源选不上', async () => {
    const { router } = setupFinancials([stub('bars-only', ['bars.daily'], 20)])
    expect(await router.routing.select('financials', 'bars-only')).toEqual({ ok: false, error: 'not_declared' })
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
      'financials',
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

/** 一个推送由测试手动驱动的 provider：行情、五档、K 线各自的数据与状态回调都能单独触发。 */
function pushSource(id: string) {
  const hooks = {
    quotes: { data: () => {}, status: (_live: boolean, _message?: string) => {} },
    depth5: { data: () => {}, status: (_live: boolean, _message?: string) => {} },
    'bars.daily': { data: () => {}, status: (_live: boolean, _message?: string) => {} },
  }
  const provider: AshareProvider = {
    id,
    name: id,
    provides: ['quotes', 'depth5', 'bars.daily'],
    open: () => ({
      feed: {
        getBars: async () => [bar(1)],
        subscribeBars: (_request, onBar, onStatus) => {
          hooks['bars.daily'] = { data: () => onBar(bar(1)), status: (live, message) => onStatus?.(live, message) }
          return () => {}
        },
        subscribeDepth: (_request, onDepth, onStatus) => {
          hooks.depth5 = {
            data: () => onDepth({ bids: [], asks: [] } as never),
            status: (live, message) => onStatus?.(live, message),
          }
          return () => {}
        },
      },
      subscribeQuotes: (_refs, onQuotes, onStatus) => {
        hooks.quotes = { data: () => onQuotes(new Map()), status: (live, message) => onStatus?.(live, message) }
        return () => {}
      },
    }),
  }
  return { provider, hooks }
}

describe('最近一次取数（#3024 审查）', () => {
  const lastOf = (router: AshareRouter, id: AshareCapabilityId) =>
    router.routing.matrix().find((item) => item.id === id)!.lastFetch

  const barsOf = (interval: string) => ({ symbol: '600519.XSHG', interval, limit: 2, signal })

  it('不认识的周期、源没有的周期：没问源，日 K 与分钟 K 原有记录不变', async () => {
    let now = 10
    const builtin = stub('ashare', BUILTIN_PROVIDES, 10, { intervals: ['D', 'M1'] })
    const router = createAshareRouter({
      base: ashareInfo(),
      builtin,
      query: async () => {
        throw new WireError('not_found', 'none')
      },
      providers: ashareProviderSet([]),
      store: createRoutingStore({}),
    })
    const { feed } = router.open({ now: () => now, every: () => () => {} })
    await feed!.getBars(barsOf('D'))
    await feed!.getBars(barsOf('M1'))
    now = 20
    for (const interval of ['M2', 'S1', 'M5', 'W'])
      expect((await reasonOf(() => feed!.getBars(barsOf(interval)))).code).toBe('unsupported')
    expect(lastOf(router, 'bars.daily')).toEqual({ source: 'ashare', at: 10, ok: true })
    expect(lastOf(router, 'bars.minute')).toEqual({ source: 'ashare', at: 10, ok: true })
  })

  it('请求本身不合法（参数不对、不是 A 股股票）：不记到数据源名下', async () => {
    let problem: WireError | null = null
    const picky: AshareProvider = {
      id: 'picky',
      name: 'Picky',
      provides: ['financials'],
      open: () => ({
        financials: async () => {
          if (problem) throw problem
          return { dataset: 'cn.financials', rows: [] } as never
        },
      }),
    }
    const { router, source } = setup([picky])
    await router.routing.select('financials', 'picky')
    await source.query!('cn.financials', { symbol: '600519.XSHG' }, signal)
    for (const rejected of [
      new WireError('invalid_request', '参数不对'),
      new WireError('source_error', '不是 A 股股票', { code: 'source_unsupported', text: '不是 A 股股票' }),
    ]) {
      problem = rejected
      await reasonOf(() => source.query!('cn.financials', { symbol: 'x' }, signal))
      expect(lastOf(router, 'financials')).toEqual({ source: 'picky', at: 0, ok: true })
    }
  })

  it('内置五档：断线后缺这只的那一轮，矩阵仍记没成', async () => {
    vi.useFakeTimers()
    try {
      let answer: 'error' | 'missing' = 'error'
      const depth = createDepth({
        tencent: {
          depth: async () => {
            if (answer === 'error') throw new Error('503')
            return new Map()
          },
        } as never,
      })
      const builtin: AshareProvider = {
        id: 'ashare',
        name: 'Builtin',
        provides: ['depth5'],
        open: () => ({
          feed: { getBars: async () => [], subscribeBars: () => () => {}, subscribeDepth: depth.subscribe },
        }),
      }
      const router = createAshareRouter({
        base: ashareInfo(),
        builtin,
        query: async () => {
          throw new WireError('not_found', 'none')
        },
        providers: ashareProviderSet([]),
        store: createRoutingStore({}),
      })
      const stop = router.open(clock).feed!.subscribeDepth!({ symbol: '600519.XSHG' }, () => {})
      await vi.advanceTimersByTimeAsync(0)
      answer = 'missing'
      // 非交易时段的间隔也在这段里走得到。
      await vi.advanceTimersByTimeAsync(10 * 60_000)
      expect(lastOf(router, 'depth5')).toMatchObject({ source: 'ashare', ok: false, error: '503' })
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it.each(['quotes', 'depth5', 'bars.daily'] as const)(
    '%s 订阅：成功、断线记原因、断线中的数据不算恢复、恢复记成功，来源一直是订阅时的',
    async (capability) => {
      let now = 1
      const mine = pushSource('mine')
      const { router } = setup([mine.provider])
      await router.routing.select(capability, 'mine')
      const source = router.open({ now: () => now, every: () => () => {} })
      const forwarded: boolean[] = []
      const status = (live: boolean) => void forwarded.push(live)
      if (capability === 'quotes') source.subscribeQuotes!([], () => {}, status)
      else if (capability === 'depth5') source.feed!.subscribeDepth!({ symbol: '600519.XSHG' }, () => {}, status)
      else source.feed!.subscribeBars({ symbol: '600519.XSHG', interval: 'D' }, () => {}, status)
      const push = mine.hooks[capability]
      push.status(true)
      expect(lastOf(router, capability)).toBeUndefined()
      push.data()
      expect(lastOf(router, capability)).toEqual({ source: 'mine', at: 1, ok: true })
      await router.routing.select(capability, 'ashare')
      now = 2
      push.status(false, 'offline')
      push.data()
      expect(lastOf(router, capability)).toEqual({ source: 'mine', at: 2, ok: false, error: 'offline' })
      now = 3
      push.status(true)
      expect(lastOf(router, capability)).toEqual({ source: 'mine', at: 3, ok: true })
      now = 4
      push.status(false)
      expect(lastOf(router, capability)).toMatchObject({
        source: 'mine',
        at: 4,
        ok: false,
        error: { message: '推送断开' },
      })
      expect(forwarded).toEqual([true, false, true, false])
    },
  )
})
