// SPDX-License-Identifier: AGPL-3.0-only
import '../../i18n/test-locale'
import {
  createSimFeed,
  loadSimDirectory,
  querySimDataset,
  simDatasetSpecs,
  subscribeSimQuotes,
} from '@katanaview/market/sim'
import { CAPABILITY_IDS, type CapabilityId, type SourceInfo, WireError } from '@katanaview/market/wire/protocol'
import { createChannelServer } from '@katanaview/market/wire/serve'
import { createMemoryTransport, type MemoryTransport } from '@katanaview/market/wire/memory-link'
import { createReplayRegistry, type ReplayRegistry, type ServiceClock } from '@katanaview/market/wire/clock'
import { type ServedSource } from '@katanaview/market/wire/source'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { parseSymbolRef, setRuntimeVenues } from '@katanaview/market/catalog'
import { playReplay, replayTime, setReplay, startReplay } from './replay'
import { createServiceSources, clockParams, SERVICE_PREFIX } from './service-sources'
import { createSourceHealth } from './source-health'
import { createFeedTraffic } from './feed-traffic'
import { feedRows } from './feed-health'
import { newConnection } from '../connect/connection'
import { describeConnection } from '../connect/connection-state'
import { summarizeConnections } from '../connect/connection-summary'
import { describeServiceStatus } from '../connect/connection-view'
import { textOf } from '../../i18n/text'

// 经本机服务的数据源：能力声明怎么变成 Datafeed 上的方法、缺的原因怎么记、清单怎么 watch、回放怎么同步给服务。
// 服务一侧用市场包真的 ChannelServer（内存传输，帧过一遍 JSON），数据是模拟市场；一致性（线上与直连逐项相等）由市场包的测试管。

const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const SIM1 = 'SIM1USDT-PERP.SIM'

const clock: ServiceClock & { set(now: number): void } = (() => {
  let now = START
  return { now: () => now, every: () => () => {}, set: (value: number) => void (now = value) }
})()

function info(without: readonly CapabilityId[] = [], patch: Partial<SourceInfo> = {}): SourceInfo {
  const capabilities: SourceInfo['capabilities'] = {}
  for (const id of CAPABILITY_IDS)
    capabilities[id] = without.includes(id)
      ? { ok: false, reason: { code: 'source_unsupported', text: `模拟源没有 ${id}` } }
      : { ok: true }
  return {
    id: 'sim',
    venues: ['SIM'],
    name: '模拟行情',
    scope: '开发与测试',
    note: '确定性的模拟市场',
    firstTime: 1_672_531_200_000,
    state: 'ready',
    capabilities,
    ...patch,
  }
}

type Rig = {
  transport: MemoryTransport
  replays: ReplayRegistry
  /** 服务那头的清单变了。 */
  publish(list: SourceInfo[]): void
}
function rig(initial: SourceInfo[]): Rig {
  let list = initial
  const listeners = new Set<() => void>()
  const replays = createReplayRegistry(clock)
  const sourceAt = (at: ServiceClock): ServedSource => ({
    feed: createSimFeed(at),
    directory: async () => loadSimDirectory(at),
    subscribeQuotes: (refs, on) => subscribeSimQuotes(refs, on, at),
    query: (dataset, params) => querySimDataset(at, dataset, params),
  })
  const transport = createMemoryTransport((io) =>
    createChannelServer({
      version: 'test',
      clock,
      replays,
      sources: {
        list: () => list,
        subscribe: (listener) => {
          listeners.add(listener)
          return () => listeners.delete(listener)
        },
      },
      resolve: (_id, at) => sourceAt(at),
      ...io,
    }),
  )
  transport.connect()
  return {
    transport,
    replays,
    publish(next) {
      list = next
      for (const listener of listeners) listener()
    },
  }
}

const signal = () => new AbortController().signal

beforeEach(() => setReplay(null))
afterEach(() => {
  setReplay(null)
  setRuntimeVenues([])
})

describe('请求失败反映到数据源上', () => {
  it('断网多次失败后，首帧报价让顶栏和行情源摘要一起恢复', async () => {
    const r = rig([info()])
    const health = createSourceHealth()
    const traffic = createFeedTraffic(Date.now, health)
    const sources = createServiceSources({ link: r.transport.link }, health, traffic)
    sources.set([info()])
    const connection = { ...newConnection({ id: 'c', provider: 'sim', env: 'live' }), on: true, autoConnect: true }
    const service = { status: 'connected', version: '1', latencyMs: 1 } as const
    const link = { status: 'up', version: '1' } as const
    const status = () => {
      const source = sources.get('service:sim')!
      const channels = describeConnection(connection, { service, link, info: info(), failure: source.failure })
      const summary = summarizeConnections(
        [connection],
        new Map([[connection.id, channels]]),
        describeServiceStatus(service, link),
      )
      const [row] = feedRows({
        sources: [source],
        opened: [source.id],
        service,
        link,
        traffic: traffic.snapshot(),
        now: Date.now(),
      })
      return { errors: summary.counts.error, connected: summary.counts.connected, state: row.state }
    }
    const quotes = vi.fn(status)
    const stop = sources.get('service:sim')!.subscribeQuotes([SIM1], quotes)
    await r.transport.flush()
    quotes.mockClear()
    r.transport.drop()
    health.fail('sim', new WireError('disconnected', '本机服务没连上'))
    health.fail('sim', new WireError('disconnected', '本机服务没连上'))
    health.fail('other', new Error('请求超时'))
    expect(status()).toEqual({ errors: 1, connected: 0, state: 'down' })
    r.transport.connect()
    await r.transport.flush()
    stop()
    expect(quotes).toHaveNthReturnedWith(1, { errors: 0, connected: 1, state: 'connected' })
    expect(health.get('other')?.category).toBe('network')
  })

  it('后台线程重报旧行情不清断网错误，收到新行情才恢复', () => {
    const health = createSourceHealth(() => START + 1)
    const traffic = createFeedTraffic(clock.now, health)
    const entry = { source: 'sim', subscriptions: 1, since: START, lastDataAt: START }
    traffic.absorb('paint', [entry])
    health.fail('sim', new Error('连接断开'))
    traffic.absorb('paint', [entry])
    expect(health.get('sim')?.category).toBe('network')
    traffic.absorb('paint', [{ ...entry, lastDataAt: START + 2 }])
    expect(health.get('sim')).toBeUndefined()
    health.fail('sim', new Error('HTTP 451'))
    traffic.absorb('paint', [{ ...entry, lastDataAt: START + 3 }])
    expect(health.get('sim')?.category).toBe('region')
  })

  it('health 记了失败：这个源重造并带上 failure、通知订阅者，请求通道沿用；成功清掉后恢复', () => {
    const r = rig([])
    const health = createSourceHealth()
    const sources = createServiceSources({ link: r.transport.link }, health)
    sources.set([info()])
    const before = sources.get(`${SERVICE_PREFIX}sim`)!
    expect(before.failure).toBeUndefined()
    let notified = 0
    sources.subscribe(() => (notified += 1))
    health.fail('sim', new Error('币安不允许这个网络所在的地区访问（HTTP 451）'))
    const after = sources.get(`${SERVICE_PREFIX}sim`)!
    expect(after).not.toBe(before)
    expect(after.failure).toMatchObject({ category: 'region' })
    expect(after.feed()).toBe(before.feed())
    expect(sources.list()).toEqual([after])
    expect(notified).toBe(1)
    health.ok('sim')
    expect(sources.get(`${SERVICE_PREFIX}sim`)!.failure).toBeUndefined()
    expect(notified).toBe(2)
  })
})

describe('能力声明变成数据源', () => {
  it('用户登记的场所（内置表里没有）：数据源一上清单，「代码.场所」就认得出来；数据源下线后不再认得（#2258，点了品种图表不接的根因）', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    expect(parseSymbolRef('BTCUSDT.MYEXCH').venue).toBeNull()
    sources.set([info([], { id: 'my-exchange', venues: ['MYEXCH'] })])
    expect(parseSymbolRef('BTCUSDT.MYEXCH').venue?.id).toBe('MYEXCH')
    sources.set([])
    expect(parseSymbolRef('BTCUSDT.MYEXCH').venue).toBeNull()
  })

  it('清单收到过没有（received）：没收到是 false，收到空清单也算收到（刷新后「正在连接」与「无此品种」的分界，#2258）', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    expect(sources.received()).toBe(false)
    sources.set([])
    expect(sources.received()).toBe(true)
  })

  it('id、名字、交易所、最早时刻来自服务；Datafeed 上只有 ok 的能力对应的方法，缺的记下原因', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info(['trades', 'liquidations', 'directory'])])
    const source = sources.get(`${SERVICE_PREFIX}sim`)!
    expect(source).toMatchObject({
      id: 'service:sim',
      venues: ['SIM'],
      scope: '开发与测试',
      firstTime: 1_672_531_200_000,
      replay: false,
    })
    expect(textOf(source.name)).toBe('模拟行情（本机服务）')
    const feed = source.feed()
    expect(feed.subscribeBars).toBeTypeOf('function')
    expect(feed.subscribeDepth).toBeTypeOf('function')
    expect(feed.getTrades).toBeUndefined()
    expect(feed.subscribeTrades).toBeUndefined()
    expect(feed.getLiquidations).toBeUndefined()
    expect(source.missing).toEqual({
      trades: '模拟源没有 trades',
      liquidations: '模拟源没有 liquidations',
      directory: '模拟源没有 directory',
    })
  })

  it('行情类能力报 disconnected 时数据源标成 offline（带服务给的原因）；只有账户断了不算', () => {
    const down = (ids: readonly CapabilityId[]): SourceInfo => {
      const base = info()
      const capabilities = { ...base.capabilities }
      for (const id of ids) capabilities[id] = { ok: false, reason: { code: 'disconnected', text: `${id} 断了` } }
      return { ...base, capabilities }
    }
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([down(['bars', 'quotes'])])
    expect(sources.get('service:sim')?.offline).toBe('bars 断了')
    sources.set([down(['account'])])
    expect(sources.get('service:sim')?.offline).toBeUndefined()
    sources.set([info()])
    expect(sources.get('service:sim')?.offline).toBeUndefined()
  })

  it('复权（#460）：bars 能力里声明了 adjust 的数据源 adjust 为真；没声明、或 bars 不可用的为假（图表不出复权开关）', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    const adjustable = info([], { id: 'adj' })
    adjustable.capabilities.bars = { ok: true, adjust: true }
    const down = info([], { id: 'down' })
    down.capabilities.bars = { ok: false, adjust: true, reason: { code: 'disconnected', text: '断了' } }
    sources.set([adjustable, info([], { id: 'plain' }), down])
    expect(sources.get('service:adj')?.adjust).toBe(true)
    expect(sources.get('service:plain')?.adjust).toBe(false)
    expect(sources.get('service:down')?.adjust).toBe(false)
  })

  it('只提供表格、没有 K 线的数据源不算行情源：不进 list()，在 infos() 里，表经 query(id) 取', async () => {
    const tables = info(['bars', 'directory', 'quotes'], { id: 'tables', datasets: simDatasetSpecs() })
    const r = rig([info(), tables])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info(), tables])
    expect(sources.list().map((source) => source.id)).toEqual(['service:sim'])
    expect(sources.get('service:tables')).toBeNull()
    expect(sources.infos().map((item) => item.id)).toEqual(['sim', 'tables'])
    const table = await sources.query('service:tables')!('sim.movers', { count: 1 }, signal())
    expect(table).toMatchObject({ dataset: 'sim.movers', source: { fallback: false } })
    expect(table.rows).toHaveLength(1)
    // 没有 query 能力的源没有这个方法。
    sources.set([info(['query']), tables])
    expect(sources.query('service:sim')).toBeNull()
  })

  it('没有品种目录时取目录失败并写原因；没有报价时订阅什么也不做', async () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info(['directory', 'quotes'])])
    const source = sources.get('service:sim')!
    await expect(source.directory()).rejects.toThrow('模拟源没有 directory')
    expect(source.subscribeQuotes([SIM1], () => {})()).toBeUndefined()
  })

  it('没连好就是「还没就绪」，写在说明里；形状不对的清单项丢掉', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info([], { state: 'needs_setup' }), { id: '' } as unknown as SourceInfo])
    expect(sources.list()).toHaveLength(1)
    expect(textOf(sources.list()[0].note)).toContain('还没配置')
  })

  it('清单没变时沿用同一个数据源对象（订阅者拿着它的 feed），变了才重建；list() 的数组在清单没变时也是同一个（界面据此判断要不要重渲染、重订阅）', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info()])
    const first = sources.get('service:sim')!
    const listed = sources.list()
    sources.set([info()])
    expect(sources.get('service:sim')).toBe(first)
    expect(sources.list()).toBe(listed)
    sources.set([info(['depth'])])
    expect(sources.get('service:sim')).not.toBe(first)
    expect(sources.get('service:sim')!.feed().subscribeDepth).toBeUndefined()
    expect(sources.get('sim')).toBeNull()
  })

  it('经线路取到的数据就是服务那头的：K 线、目录、报价', async () => {
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info()])
    const source = sources.get('service:sim')!
    const direct = createSimFeed(clock)
    const request = { symbol: SIM1, interval: 'M1', limit: 20, signal: signal() }
    const bars = await source.feed().getBars(request)
    expect(bars).toHaveLength(20)
    expect(bars).toEqual(await direct.getBars(request))
    const directory = await source.directory()
    expect(directory.instruments.map((item) => item.ref)).toContain(SIM1)
    const quotes: string[] = []
    const stop = source.subscribeQuotes([SIM1], (map) => quotes.push(...map.keys()))
    await r.transport.flush()
    stop()
    expect(quotes).toContain(SIM1)
  })
})

describe('watch：跟着服务的清单走', () => {
  it('链路连上就开 sources.watch，服务那头清单变了跟着变；断开时留着上次的清单，重新连上再收', async () => {
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    const notified: number[] = []
    sources.subscribe(() => notified.push(sources.list().length))
    const stop = sources.watch()
    await r.transport.flush()
    expect(sources.list().map((source) => source.id)).toEqual(['service:sim'])

    r.publish([info(), info([], { id: 'other', name: '另一个' })])
    await r.transport.flush()
    expect(sources.list().map((source) => source.id)).toEqual(['service:sim', 'service:other'])

    // 断了：清单还在（面板的订阅靠链路自己按 since 续上，不用重接）。
    r.transport.drop()
    expect(sources.list()).toHaveLength(2)
    r.publish([info()])
    r.transport.connect()
    await r.transport.flush()
    expect(sources.list().map((source) => source.id)).toEqual(['service:sim'])
    expect(notified.length).toBeGreaterThanOrEqual(3)

    stop()
    r.publish([])
    await r.transport.flush()
    expect(sources.list()).toHaveLength(1)
  })
})

describe('回放同步', () => {
  const clockOf = { now: () => START }
  const replayOf = () =>
    startReplay({ session: 3, scope: 'all', owner: 'p1', start: START - 86_400_000, step: 60_000, speed: 1 }, START)

  it('带 replay 的数据源：id 带编号和服务的数据源 id；先把时钟同步给服务，再出数据', async () => {
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info()])
    setReplay(replayOf())
    const replay = sources.replaySource('service:sim', 3, clockOf)!
    expect(replay).toMatchObject({ id: 'replay-3@service:sim', venues: ['SIM'], replay: true })
    expect(textOf(replay.name)).toBe('回放')
    expect(sources.replaySource('service:sim', 3, clockOf)).toBe(replay)
    // 同步的参数是服务端校验严格的那几项。
    const sent = r.transport.frames.up.map((text) => JSON.parse(text)).find((frame) => frame.op === 'replay.set')
    expect(sent.params).toEqual(clockParams(replayOf()))
    // 第一个请求紧跟在同步后面：服务那头这一段回放已经登记了，K 线是回放那一刻的，不是现在的。
    const [bar] = await replay.feed().getBars({ symbol: SIM1, interval: 'M1', limit: 1, signal: signal() })
    expect(bar.time).toBe(Math.floor((START - 86_400_000) / 60_000) * 60_000)
    expect(r.replays.clockFor(3)).not.toBeNull()
  })

  it('没有图表取数的回放也同步给服务：回放账户的撮合和风控按服务里这一段的时钟走', async () => {
    const r = rig([info()])
    createServiceSources({ link: r.transport.link })
    setReplay(replayOf())
    await r.transport.flush()
    expect(r.replays.clockFor(3)).not.toBeNull()
  })

  it('播放、暂停这些改动带更大的 rev 再同步一次；退出回放时告诉服务丢掉这一段', async () => {
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info()])
    setReplay(replayOf())
    sources.replaySource('service:sim', 3, clockOf)
    await r.transport.flush()
    const playing = playReplay(replayOf(), true, START + 1000)
    setReplay(playing)
    await r.transport.flush()
    const revs = r.transport.frames.up
      .map((text) => JSON.parse(text))
      .filter((frame) => frame.op === 'replay.set')
      .map((frame) => frame.params.rev)
    expect(revs).toEqual([1, 2])
    expect(r.replays.clockFor(3)).not.toBeNull()
    setReplay(null)
    await r.transport.flush()
    expect(r.replays.clockFor(3)).toBeNull()
  })

  it('主线程播放时定期报「已播到」，暂停就不报；退出时带上停在的那一刻', async () => {
    vi.useFakeTimers({ now: START, toFake: ['setInterval', 'clearInterval', 'Date'] })
    try {
      const r = rig([info()])
      const stop = createServiceSources({ link: r.transport.link }).watch()
      const frames = (op: string) =>
        r.transport.frames.up.map((text) => JSON.parse(text)).filter((frame) => frame.op === op)
      setReplay(replayOf())
      await vi.advanceTimersByTimeAsync(500)
      expect(frames('replay.seen')).toEqual([])
      const playing = playReplay(replayOf(), true, Date.now())
      setReplay(playing)
      await vi.advanceTimersByTimeAsync(2000)
      const times = frames('replay.seen').map((frame) => frame.params.time)
      expect(times.length).toBeGreaterThan(10)
      expect(times.at(-1)).toBeGreaterThan(playing.time)
      setReplay(null)
      expect(frames('replay.end').at(-1).params).toEqual({ session: 3, time: replayTime(playing, Date.now()) })
      stop()
    } finally {
      vi.useRealTimers()
    }
  })

  it('刷新、关掉页面时告诉服务丢掉这一段：不然回放账户的单子挂在一个停住的时钟上', async () => {
    const page = new EventTarget()
    vi.stubGlobal('addEventListener', page.addEventListener.bind(page))
    try {
      const r = rig([info()])
      createServiceSources({ link: r.transport.link })
      setReplay(replayOf())
      await r.transport.flush()
      expect(r.replays.clockFor(3)).not.toBeNull()
      page.dispatchEvent(new Event('pagehide'))
      await r.transport.flush()
      expect(r.replays.clockFor(3)).toBeNull()
      // 从前进后退缓存里回来：回放还在，服务那头也补上。
      page.dispatchEvent(new Event('pageshow'))
      await r.transport.flush()
      expect(r.replays.clockFor(3)).not.toBeNull()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('断线重连后把当前的回放再同步一遍（服务重启后它那头是空的）', async () => {
    const r = rig([info()])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info()])
    setReplay(replayOf())
    sources.replaySource('service:sim', 3, clockOf)
    await r.transport.flush()
    r.transport.drop()
    r.transport.connect()
    await r.transport.flush()
    const sets = r.transport.frames.up.filter((text) => text.includes('"replay.set"'))
    expect(sets.length).toBeGreaterThanOrEqual(2)
  })

  it('服务没有回放能力、或没有这个数据源：不给回放数据源', () => {
    const r = rig([])
    const sources = createServiceSources({ link: r.transport.link })
    sources.set([info(['replay'])])
    expect(sources.canReplay('service:sim')).toBe(false)
    expect(sources.replaySource('service:sim', 1, clockOf)).toBeNull()
    expect(sources.replaySource('service:nope', 1, clockOf)).toBeNull()
  })
})
