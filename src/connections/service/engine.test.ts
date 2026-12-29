// SPDX-License-Identifier: AGPL-3.0-only
import { createChannelServer } from '@katanaview/market/wire/serve'
import { createMemoryTransport } from '@katanaview/market/wire/memory-link'
import { createReplayRegistry } from '@katanaview/market/wire/clock'
import { type EngineHost, type EngineSnapshot, type EngineView } from '@katanaview/market/wire/engine'
import { describe, expect, it } from 'vite-plus/test'
import '../../i18n/i18n'
import { createEngineStore, describeEngine } from './engine'

// 界面一侧的引擎订阅（#409）：经真的通道服务（内存传输）拿视图、发停止，结果记在 stop 里；以及引擎那盏灯怎么算。

const T0 = 1_760_000_000_000

const SNAPSHOT: EngineSnapshot = {
  engine: { node: 'katana-engine', exec: 'replay', venue: 'OKX', state: 'running', halted: null, ts: T0 },
  account: { accountId: 'OKX-001', balances: [{ currency: 'USDT', total: '10000', free: '9900', locked: '100' }] },
  strategies: [
    {
      strategyId: 'Plan-demo',
      planId: 'demo',
      instrumentId: 'BTC-USDT-SWAP.OKX',
      side: 'long',
      state: 'RUNNING',
      done: false,
      entryPrice: '68000.0',
      stopPrice: '68400.0',
      extreme: '69000.0',
      errors: [],
      catalogId: null,
      catalogVersion: null,
    },
  ],
  catalog: [],
  orders: [],
  fills: [],
  fillsTotal: null,
  fillsTruncated: false,
  positions: [],
  instances: [],
  instruments: [],
  interventions: null,
}

function setup(stop: EngineHost['stop'] = async () => ({ ok: true }), more: Partial<EngineHost> = {}) {
  let push: (view: EngineView) => void = () => {}
  let watches = 0
  const host: EngineHost = {
    watch(on) {
      watches += 1
      push = on
      on({ link: 'connecting', url: 'ws://127.0.0.1:47710', snapshot: null, receivedAt: null, records: {} })
      return () => {}
    },
    stop,
    preview: async () => ({ ok: false as const, message: 'no preview' }),
    setPlanLevels: async () => ({ ok: true }),
    volumes: async () => ({ ok: false as const, message: 'no volumes' }),
    setLimits: async () => ({ ok: true }),
    confirmLimits: async () => ({ ok: true }),
    cancelLimits: async () => ({ ok: true }),
    release: async () => ({ ok: true }),
    resolve: async () => ({ ok: true }),
    setDrawdownGate: async () => ({ ok: true }),
    catalog: async () => ({ ok: false as const, message: 'no catalog' }),
    create: async () => ({ ok: false as const, message: 'no create' }),
    tradeLocked: async () => {},
    instance: async () => ({ ok: true }),
    claim: async () => ({ ok: true }),
    setParams: async () => ({ ok: true }),
    ...more,
  }
  const transport = createMemoryTransport((io) => {
    const clock = { now: () => T0, every: () => () => {} }
    return createChannelServer({
      version: 'test',
      role: 'ui',
      clock,
      replays: createReplayRegistry(clock),
      sources: { list: () => [], subscribe: () => () => {} },
      resolve: () => null,
      engine: host,
      ...io,
    })
  })
  transport.connect()
  const store = createEngineStore(transport.link, () => T0)
  return { transport, store, push: (view: EngineView) => push(view), watches: () => watches }
}

describe('createEngineStore', () => {
  it('改价没成：outcome、loosens 原样到界面；交易锁那句换掉、outcome 照带', async () => {
    const answers = [
      { ok: false as const, message: 'why', outcome: 'partial' },
      { ok: false as const, message: 'why', outcome: 'refused', loosens: ['stop'] },
      { ok: false as const, message: 'locked', outcome: 'refused', error: 'trading_locked' as const },
    ]
    const { store } = setup(undefined, { setPlanLevels: async () => answers.shift()! })
    const send = () => store.setPlanLevels('trend-btc', { stop: '1', confirmed: false })
    expect(await send()).toEqual({ ok: false, message: 'why', outcome: 'partial' })
    expect(await send()).toEqual({ ok: false, message: 'why', outcome: 'refused', loosens: ['stop'] })
    expect(await send()).toEqual({
      ok: false,
      message: '先解开顶栏的交易锁',
      outcome: 'refused',
      error: 'trading_locked',
    })
  })

  it('有人看才订阅，收到服务推的视图', async () => {
    const { transport, store, push } = setup()
    expect(store.get().view).toBeNull()
    const stop = store.subscribe(() => {})
    await transport.flush()
    expect(store.get().view?.link).toBe('connecting')
    push({ link: 'connected', url: 'ws://127.0.0.1:47710', snapshot: SNAPSHOT, receivedAt: T0, records: {} })
    await transport.flush()
    expect(store.get().view?.snapshot?.strategies[0]?.stopPrice).toBe('68400.0')
    stop()
  })

  it('重试：关掉订阅再开一遍，向服务重新要一份引擎视图；没人看时什么也不做', async () => {
    const { transport, store, push, watches } = setup()
    store.retry()
    await transport.flush()
    expect(watches()).toBe(0)
    const stop = store.subscribe(() => {})
    await transport.flush()
    expect(watches()).toBe(1)
    store.retry()
    await transport.flush()
    expect(watches()).toBe(2)
    push({ link: 'connected', url: 'ws://127.0.0.1:47710', snapshot: SNAPSHOT, receivedAt: T0, records: {} })
    await transport.flush()
    expect(store.get().view?.snapshot).not.toBeNull()
    stop()
  })

  it('停止：引擎确认就是 ok，没确认就是 failed 并带原因', async () => {
    const ok = setup()
    expect(await ok.store.stop()).toEqual({ ok: true })
    expect(ok.store.get().stop).toEqual({ status: 'ok', at: T0 })

    const failed = setup(async () => ({ ok: false, message: '引擎桥没有连上' }))
    expect(await failed.store.stop()).toEqual({ ok: false, message: '引擎桥没有连上' })
    expect(failed.store.get().stop).toEqual({ status: 'failed', at: T0, message: '引擎桥没有连上' })
  })

  it('停止原因（#708）经服务交给引擎：去掉首尾空白，没填、只有空白的不带', async () => {
    const reasons: (string | undefined)[] = []
    const { store } = setup(async (reason) => {
      reasons.push(reason)
      return { ok: true }
    })
    await store.stop(' 交易锁 ')
    await store.stop('   ')
    await store.stop()
    expect(reasons).toEqual(['交易锁', undefined, undefined])
  })

  it('解锁、处理例外单没等到回执：说可能已经改了，不当成没做', async () => {
    const silent = async () => ({ ok: false as const, message: 'no acknowledgement', unanswered: true })
    const { store } = setup(undefined, { release: silent, resolve: silent })
    const maybe = { ok: false, message: expect.stringContaining('可能已经改了') as string }
    expect(await store.release({ lock: 'halt', id: null, token: 't1' })).toEqual(maybe)
    expect(await store.resolve({ id: 'ex-1', token: 'k1' })).toEqual(maybe)
  })

  it('暂停、恢复没等到回执：带着 unanswered 交给界面，明确被拒的不带', async () => {
    const silent = setup(undefined, {
      instance: async () => ({ ok: false as const, message: 'no acknowledgement', unanswered: true }),
    })
    for (const command of ['pause', 'resume'] as const)
      expect(await silent.store.instance(command, 'trend-eth')).toMatchObject({ ok: false, unanswered: true })
    const refused = setup(undefined, { instance: async () => ({ ok: false as const, message: 'no' }) })
    expect(await refused.store.instance('resume', 'trend-eth')).toEqual({ ok: false, message: 'no' })
  })

  it('前一次还在等回执、这次没发出去：直说没发，不说可能已经改了', async () => {
    const busy = async () => ({ ok: false as const, message: 'not sent', busy: true })
    const { store } = setup(undefined, { release: busy, resolve: busy })
    const wait = { ok: false, message: expect.stringContaining('没有发出去') as string }
    expect(await store.release({ lock: 'halt', id: null, token: 't1' })).toEqual(wait)
    expect(await store.resolve({ id: 'ex-1', token: 'k1' })).toEqual(wait)
  })

  it('服务没配引擎：停止不记成「未确认」', async () => {
    const transport = createMemoryTransport((io) => {
      const clock = { now: () => T0, every: () => () => {} }
      return createChannelServer({
        version: 'test',
        role: 'ui',
        clock,
        replays: createReplayRegistry(clock),
        sources: { list: () => [], subscribe: () => () => {} },
        resolve: () => null,
        ...io,
      })
    })
    transport.connect()
    const store = createEngineStore(transport.link, () => T0)
    expect((await store.stop()).ok).toBe(false)
    expect(store.get().stop).toEqual({ status: 'idle' })
  })

  it('见过引擎以后本机服务断了：停止算失败，不装作停了', async () => {
    const { transport, store } = setup()
    const unsubscribe = store.subscribe(() => {})
    await transport.flush()
    transport.drop()
    const result = await store.stop()
    expect(result.ok).toBe(false)
    expect(store.get().stop.status).toBe('failed')
    unsubscribe()
  })
})

describe('describeEngine', () => {
  const view = (patch: Partial<EngineView>): EngineView => ({
    link: 'connected',
    url: 'ws://127.0.0.1:47710',
    snapshot: SNAPSHOT,
    receivedAt: T0,
    records: {},
    ...patch,
  })
  const at = (v: EngineView | null, now = T0) => describeEngine({ view: v, stop: { status: 'idle' } }, now)

  it('按连接、新鲜度、引擎状态、策略错误分档', () => {
    expect(at(null).text).toBe('未连接')
    expect(at(view({ link: 'off' })).text).toBe('未配置')
    expect(at(view({ link: 'connecting', snapshot: null, receivedAt: null, records: {} })).led).toBe('warn')
    // 桥连不上：说人话，原始报错放 raw，不进 detail。
    const refused = 'cannot reach the engine: connect ECONNREFUSED 127.0.0.1:47710'
    expect(at(view({ link: 'connecting', snapshot: null, receivedAt: null, records: {}, message: refused }))).toEqual({
      led: 'warn',
      text: '引擎没在运行',
      detail: '先在本机启动引擎，本机服务会自己连上它',
      raw: refused,
    })
    expect(at(view({}))).toMatchObject({ led: 'ok', text: '运行中' })
    expect(at(view({}), T0 + 10_000)).toMatchObject({ led: 'warn', text: '没有回音' })
    // 引擎还在 v1：不是通用的「等引擎」，明说协议不匹配和要升到哪一版
    const mismatch = at({ ...view({}), snapshot: null, protocolMismatch: { engine: 1, required: 2 } })
    expect(mismatch).toMatchObject({ led: 'danger', text: '协议不匹配' })
    expect(mismatch.detail).toContain('v1')
    expect(mismatch.detail).toContain('v2')
    const stopped = { ...SNAPSHOT, engine: { ...SNAPSHOT.engine, state: 'stopped' } }
    expect(at(view({ snapshot: stopped })).text).toBe('已停止')
    // 引擎停了以后桥跟着关：仍说「已停止」，不说「没有回音」。
    expect(at(view({ snapshot: stopped, link: 'connecting' }), T0 + 10_000).text).toBe('已停止')
    // 常驻节点被面板停下：桥还在报，写出原因和怎么解除。
    const halted = { ...SNAPSHOT, engine: { ...SNAPSHOT.engine, state: 'stopped', halted: '面板发来停止' } }
    expect(at(view({ snapshot: halted }))).toMatchObject({
      text: '已停止',
      detail: '面板发来停止；确认后在本机跑 engine --resume 再重启节点',
    })
    const broken = { ...SNAPSHOT, strategies: [{ ...SNAPSHOT.strategies[0]!, errors: ['boom'] }] }
    expect(at(view({ snapshot: broken }))).toMatchObject({ led: 'danger' })
  })
})
