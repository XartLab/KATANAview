// SPDX-License-Identifier: AGPL-3.0-only
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { describe, expect, it } from 'vite-plus/test'
import { bridgeFrame } from '../dev/fake-engine.ts'
import { createEventLog, rankEvents } from './events.ts'
import { createHealthRegistry, HEARTBEAT_STALE_MS, percentile, WINDOW_MS } from './health.ts'
import { LINK_GRACE_MS, createMonitor, type AccountConnectionInfo } from './monitor.ts'
import { checkSync } from './sync.ts'

/** 引擎里策略号就是实例号；样例帧用的是手工计划的名字，这里换成 trend-btc 这个实例。 */
const frame = (overrides: Record<string, unknown> = {}) =>
  engineSnapshotSchema.parse(JSON.parse(JSON.stringify(bridgeFrame(overrides)).replaceAll('Plan-demo', 'trend-btc')))

/** 两个实例同做 BTC，编号一个是另一个的前半截。rows 是各自策略说的方向和名下的仓。 */
const twins = (rows: Record<string, { plan?: string; held?: string }>) => {
  const base = JSON.parse(JSON.stringify(bridgeFrame())) as Record<'instances' | 'strategies' | 'positions', object[]>
  const ids = ['A1', 'A10']
  const pick = (key: 'plan' | 'held') => ids.filter((id) => rows[id]?.[key])
  return frame({
    instances: ids.map((id) => ({ ...base.instances[0], id })),
    strategies: pick('plan').map((id) => ({ ...base.strategies[0], strategy_id: id, side: rows[id]!.plan })),
    positions: pick('held').map((id) => ({ ...base.positions[0], strategy_id: id, position_side: rows[id]!.held })),
  })
}

function rig() {
  let now = 1_000_000
  const timers: { ms: number; tick: () => void }[] = []
  const clock = {
    now: () => now,
    every: (ms: number, tick: () => void) => {
      timers.push({ ms, tick })
      return () => {}
    },
  }
  let accounts: AccountConnectionInfo[] = []
  const accountListeners = new Set<() => void>()
  let engineListener: ((view: EngineView) => void) | null = null
  const monitor = createMonitor({
    clock,
    accounts: {
      list: () => accounts,
      watch: (listener) => {
        accountListeners.add(listener)
        return () => accountListeners.delete(listener)
      },
    },
    engine: {
      watch: (listener) => {
        engineListener = listener
        return () => {}
      },
    },
  })
  return {
    monitor,
    advance: (ms: number) => {
      now += ms
    },
    setAccounts: (next: AccountConnectionInfo[]) => {
      accounts = next
      for (const listener of accountListeners) listener()
    },
    push: (snapshot: ReturnType<typeof frame> | null, extra: Partial<EngineView> = {}) =>
      engineListener?.({ link: 'connected', url: 'ws://x', snapshot, records: {}, receivedAt: now, ...extra }),
  }
}

describe('health registry', () => {
  it('分位用最近邻，没有样本是 null', () => {
    let now = 0
    const registry = createHealthRegistry(() => now)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    expect(registry.get('a')?.latency).toBeNull()
    for (const ms of [10, 20, 30, 40, 100]) registry.latency('a', ms)
    expect(registry.get('a')?.latency).toEqual({ p50: 30, p95: 100, p99: 100, count: 5 })
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2)
    now = WINDOW_MS + 1
    expect(registry.get('a')?.latency).toBeNull()
  })

  it('错误只数窗口内的，累计另算', () => {
    let now = 0
    const registry = createHealthRegistry(() => now)
    registry.observe('a', { kind: 'instance', name: 'a', state: 'up' })
    registry.fail('a', 'x')
    now = WINDOW_MS + 1
    registry.fail('a', 'y')
    expect(registry.get('a')?.errors).toMatchObject({ count: 1, total: 2, last: 'y' })
  })

  it('报过心跳又超时没有新的，标 stale', () => {
    let now = 0
    const registry = createHealthRegistry(() => now)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    expect(registry.get('a')?.stale).toBe(false)
    registry.beat('a')
    now = HEARTBEAT_STALE_MS + 1
    expect(registry.get('a')?.stale).toBe(true)
  })
})

describe('events', () => {
  it('没解除的 action 排最前，解除后落到后面', () => {
    const log = createEventLog(
      () => 1,
      (() => {
        let n = 0
        return () => `e${++n}`
      })(),
    )
    log.append({ tier: 'record', code: 'a', subject: 's', detail: '' })
    const down = log.append({ tier: 'action', code: 'link.down', subject: 's', detail: '', key: 'k' })
    log.append({ tier: 'notice', code: 'n', subject: 's', detail: '' })
    expect(log.list()[0]?.id).toBe(down.id)
    expect(down.needsAction).toBe(true)
    expect(log.resolve('k')).toBe(1)
    expect(log.list().map((event) => event.code)).toEqual(['n', 'link.down', 'a'])
    expect(rankEvents([])).toEqual([])
  })
})

describe('sync', () => {
  it('策略说有仓而账户没有，是未同步；对得上是同步；没有关联的策略是未知', () => {
    expect(checkSync(frame()).map((item) => item.state)).toEqual(['synced', 'unknown'])
    const broken = frame({ positions: [] })
    const [btc] = checkSync(broken)
    expect(btc).toMatchObject({ instanceId: 'trend-btc', state: 'unsynced' })
    expect(btc?.detail).toContain('strategy long, account flat')
  })

  it('多空同时有仓对不上，跟顺序无关；有仓的品种没有策略可对是未知', () => {
    const base = twins({ A1: { plan: 'long', held: 'LONG' } })
    const [long] = base.positions
    const short = { ...long!, positionSide: 'SHORT' }
    const state = (positions: typeof base.positions) => checkSync({ ...base, positions })[0]?.state
    expect(state([long!, short])).toBe('unsynced')
    expect(state([short, long!])).toBe('unsynced')
    expect(state([long!, { ...short, instrumentId: 'ETH-USDT-SWAP.OKX' }])).toBe('unknown')
  })

  it('同品种的另一个实例、编号前半截一样的实例都不算自己的', () => {
    const states = (rows: Parameters<typeof twins>[0]) => checkSync(twins(rows)).map((item) => item.state)
    expect(states({ A10: { plan: 'long', held: 'LONG' } })).toEqual(['unknown', 'synced'])
    expect(states({ A1: { plan: 'long' }, A10: { plan: 'long', held: 'LONG' } })).toEqual(['unsynced', 'synced'])
  })
})

describe('monitor', () => {
  it('没有任何输入时什么都不报：没有组件、没有引擎', () => {
    const { monitor } = rig()
    expect(monitor.snapshot()).toMatchObject({ engine: null, components: [], instances: [], events: [] })
  })

  it('账户连接断线：灯变 down、出一条要人处理的「断线」，恢复后解除并记一条恢复', () => {
    const { monitor, setAccounts, advance } = rig()
    setAccounts([{ id: 'okx-demo', link: 'live', connected: true }])
    expect(monitor.snapshot().components.find((item) => item.id === 'account:okx-demo')?.state).toBe('up')
    advance(1000)
    setAccounts([{ id: 'okx-demo', link: 'down', connected: true, reason: 'socket closed' }])
    expect(monitor.snapshot().components[0]?.state).toBe('down')
    advance(LINK_GRACE_MS)
    monitor.refresh()
    const down = monitor.snapshot()
    expect(down.components[0]).toMatchObject({ state: 'down', reason: 'socket closed' })
    expect(down.events[0]).toMatchObject({ code: 'link.down', tier: 'action', needsAction: true, resolvedAt: null })
    setAccounts([{ id: 'okx-demo', link: 'live', connected: true }])
    const up = monitor.snapshot()
    expect(up.events.find((event) => event.code === 'link.down')?.resolvedAt).not.toBeNull()
    expect(up.events.some((event) => event.code === 'link.up')).toBe(true)
  })

  it('短抖动不记：断不满 30 秒就恢复，断线和恢复两条都没有；重连途中的 connecting 不重新计时', () => {
    const { monitor, setAccounts, advance } = rig()
    const link = (value: string) => setAccounts([{ id: 'okx-demo', link: value, connected: true }])
    for (let i = 0; i < 5; i++) {
      link('live')
      advance(1000)
      link('down')
      advance(LINK_GRACE_MS - 1)
      monitor.refresh()
    }
    link('live')
    expect(monitor.snapshot().events).toEqual([])
    link('down')
    advance(LINK_GRACE_MS / 2)
    link('connecting')
    advance(LINK_GRACE_MS / 2)
    link('down')
    expect(monitor.snapshot().events.map((event) => event.code)).toEqual(['link.down'])
  })

  it('断线后先手动断开（idle）再连上，原来那条断线也解除', () => {
    const { monitor, setAccounts, advance } = rig()
    setAccounts([{ id: 'qmt', link: 'live', connected: true }])
    advance(1000)
    setAccounts([{ id: 'qmt', link: 'down', connected: true }])
    advance(LINK_GRACE_MS)
    monitor.refresh()
    setAccounts([{ id: 'qmt', link: 'idle', connected: false }])
    expect(monitor.snapshot().events.find((event) => event.code === 'link.down')?.resolvedAt).toBeNull()
    setAccounts([{ id: 'qmt', link: 'live', connected: true }])
    const { events } = monitor.snapshot()
    expect(events.find((event) => event.code === 'link.down')?.resolvedAt).not.toBeNull()
    expect(events.filter((event) => event.code === 'link.up')).toHaveLength(1)
  })

  it('没连上的连接不算断线', () => {
    const { monitor, setAccounts } = rig()
    setAccounts([{ id: 'okx-demo', link: 'idle', connected: false }])
    expect(monitor.snapshot().components[0]?.state).toBe('unknown')
    expect(monitor.snapshot().events).toEqual([])
  })

  it('引擎帧：实例、同步；仓位对不上就出「未同步」，对上了解除', () => {
    const { monitor, push } = rig()
    push(frame())
    expect(monitor.snapshot().instances.map((item) => [item.id, item.sync.state])).toEqual([
      ['trend-btc', 'synced'],
      ['trend-eth', 'unknown'],
    ])
    push(frame({ positions: [] }))
    const broken = monitor.snapshot()
    expect(broken.instances[0]?.sync.state).toBe('unsynced')
    expect(broken.events.find((event) => event.code === 'instance.unsynced')).toMatchObject({
      tier: 'action',
      subject: 'trend-btc',
    })
    push(frame())
    expect(monitor.snapshot().events.find((event) => event.code === 'instance.unsynced')?.resolvedAt).not.toBeNull()
  })

  it('这一帧认不出策略，未同步的告警还在；停了又没仓才解除。仓位只数自己的', () => {
    const { monitor, push } = rig()
    const alarm = () => monitor.snapshot().events.find((event) => event.code === 'instance.unsynced')
    push(twins({ A1: { plan: 'long' }, A10: { plan: 'long', held: 'LONG' } }))
    expect(alarm()).toMatchObject({ subject: 'A1', resolvedAt: null })
    expect(monitor.snapshot().instances.map((item) => item.position)).toEqual([null, '0.01'])
    const lost = twins({ A10: { plan: 'long', held: 'LONG' } })
    push(lost)
    expect(alarm()?.resolvedAt).toBeNull()
    push({ ...lost, instances: lost.instances.map((item) => ({ ...item, state: 'stopped' as const })) })
    expect(alarm()?.resolvedAt).not.toBeNull()
  })

  it('停了还报着方向、又没仓：不反复告警；实例删了告警跟着解除', () => {
    const { monitor, push } = rig()
    const open = () => monitor.snapshot().events.filter((event) => event.needsAction && event.resolvedAt === null)
    const at = (state: string) => {
      const next = twins({ A1: { plan: 'long' } })
      return { ...next, instances: next.instances.map((item) => ({ ...item, state: state as 'running' })) }
    }
    push(at('running'))
    expect(open().map((event) => event.code)).toEqual(['instance.unsynced'])
    for (let step = 0; step < 4; step += 1) {
      push(at('stopped'))
      expect(open()).toEqual([])
    }
    push(at('error'))
    expect(
      open()
        .map((event) => event.code)
        .sort(),
    ).toEqual(['instance.error', 'instance.error', 'instance.unsynced'])
    push({ ...at('error'), instances: [] })
    expect(open()).toEqual([])
  })

  it('没解除的告警不会被后来的记录挤掉', () => {
    const log = createEventLog(() => 1)
    log.append({ tier: 'action', code: 'instance.unsynced', subject: 'A1', detail: '', key: 'k' })
    for (let step = 0; step < 1000; step += 1) log.append({ tier: 'record', code: 'r', subject: 's', detail: '' })
    expect(log.open('k')).toBe(true)
    for (let step = 0; step < 600; step += 1)
      log.append({ tier: 'action', code: 'a', subject: 's', detail: '', key: `a${step}` })
    for (let step = 0; step < 600; step += 1) log.resolve(`a${step}`)
    log.append({ tier: 'record', code: 'r', subject: 's', detail: '' })
    expect(log.list()).toHaveLength(501)
  })

  it('一个实例做两个品种，报过的错只记一次', () => {
    const { monitor, push } = rig()
    const base = twins({ A1: { plan: 'long', held: 'LONG' } })
    const [plan] = base.strategies
    const next = (errors: string[]) => ({
      ...base,
      strategies: [
        { ...plan!, errors: [] },
        { ...plan!, instrumentId: 'ETH-USDT-SWAP.OKX', errors },
      ],
    })
    push(next([]))
    for (let step = 0; step < 3; step += 1) push(next(['e1']))
    expect(monitor.snapshot().instances[0]?.health?.errors.count).toBe(1)
  })

  it('待认领的仓带条数给交班摘要，没有不带这个键', () => {
    const { monitor, push } = rig()
    const [first, ...rest] = bridgeFrame().instances as Record<string, unknown>[]
    const leg = { instrument_id: 'BTC-USDT-SWAP.OKX', quantity: '1', avg_price: '2' }
    push(frame({ instances: [{ ...first, unclaimed: [leg] }, ...rest] }))
    expect(monitor.snapshot().instances.map((item) => item.unclaimed)).toEqual([1, undefined])
  })

  it('策略报错：每多一条就记一次，错误数读数跟着变', () => {
    const { monitor, push } = rig()
    const withErrors = (errors: string[]) =>
      frame({ strategies: [{ ...(bridgeFrame().strategies as Record<string, unknown>[])[0], errors }] })
    push(withErrors([]))
    expect(monitor.snapshot().instances[0]?.health?.errors.count).toBe(0)
    push(withErrors(['e1', 'e2', 'e3']))
    expect(monitor.snapshot().instances[0]?.health?.errors).toMatchObject({ count: 3, last: 'e3' })
    push(withErrors(['e1', 'e2', 'e3']))
    expect(monitor.snapshot().instances[0]?.health?.errors.count).toBe(3)
  })

  it('引擎很久没有新帧就算断，出「断线」', () => {
    const { monitor, push, advance } = rig()
    push(frame())
    expect(monitor.snapshot().engine?.fresh).toBe(true)
    advance(10_000)
    monitor.refresh()
    expect(monitor.snapshot().engine?.fresh).toBe(false)
    expect(monitor.snapshot().events.find((event) => event.code === 'link.down')?.subject).toBe('engine')
  })

  it('引擎帧间隔记成延迟样本', () => {
    const { monitor, push, advance } = rig()
    push(frame())
    advance(500)
    push(frame())
    expect(monitor.snapshot().components.find((item) => item.id === 'engine')?.latency).toMatchObject({
      p50: 500,
      count: 1,
    })
  })
})

describe('引擎提醒进事件流 (k-atana#3881)', () => {
  const notice = (id: string, at: number, kind: string, severity = 'info') => ({
    id,
    at,
    kind,
    severity,
    title: `t-${id}`,
    body: `b-${id}`,
  })
  const withNotices = (rows: ReturnType<typeof notice>[]) => {
    const raw = JSON.parse(JSON.stringify(bridgeFrame())) as { engine: object }
    return engineSnapshotSchema.parse({ ...raw, engine: { ...raw.engine, notices: rows } })
  }

  it('服务起来之后的每条记一次，旧的不补记；一律 notice，路由不会再推一遍', () => {
    const { monitor, push } = rig()
    const rows = [
      notice('old', 1, 'engine.fill'),
      notice('fill', 1_000_000, 'engine.fill'),
      notice('stop', 1_000_001, 'engine.fill', 'alert'),
      notice('exit', 1_000_002, 'engine.engine_exited', 'alert'),
      notice('daily', 1_000_003, 'engine.daily_report'),
    ]
    push(withNotices(rows))
    push(withNotices(rows))
    const recorded = monitor
      .snapshot()
      .events.filter((event) => event.code.startsWith('engine.'))
      .map((event) => `${event.ref}:${event.code}:${event.tier}`)
    expect(recorded.sort()).toEqual([
      'daily:engine.report:notice',
      'exit:engine.restart:notice',
      'fill:engine.fill:notice',
      'stop:engine.stop:notice',
    ])
  })
})

describe('没人停策略的两种帧不记「停了」', () => {
  const base = bridgeFrame() as unknown as Record<'instances' | 'strategies', Record<string, unknown>[]> & {
    engine: Record<string, unknown>
  }
  /** 一个实例 trend-btc：实例状态、它那一行策略的状态、引擎那几项。 */
  const at = (state: string, strategyState = 'RUNNING', engine: Record<string, unknown> = {}) =>
    frame({
      engine: { ...base.engine, halted: null, ...engine },
      instances: [{ ...base.instances[0], id: 'trend-btc', state }],
      strategies: [{ ...base.strategies[0], strategy_id: 'trend-btc', state: strategyState }],
    })
  const setup = () => {
    const made = rig()
    const moves = () =>
      made.monitor
        .snapshot()
        .events.filter((event) => event.code === 'instance.state')
        .map((event) => event.detail)
    const send = (snapshot: ReturnType<typeof frame> | null, extra: Partial<EngineView> = {}) => {
      made.advance(500)
      made.push(snapshot, extra)
    }
    const restart = () => {
      send(at('running'), { link: 'connecting' })
      send(null, { receivedAt: null })
    }
    return { ...made, send, restart, moves }
  }

  it('退出前的最后一帧：实例不记停了；引擎断开照样记', () => {
    const { send, moves, monitor } = setup()
    send(at('running'))
    send(at('stopped', 'STOPPED', { state: 'stopped' }))
    send(at('stopped', 'STOPPED', { state: 'stopped' }), { link: 'connecting' })
    expect(moves()).toEqual([])
    expect(monitor.snapshot().events.find((event) => event.code === 'link.down')?.subject).toBe('engine')
  })

  it('面板发停止（halted 有原因）照记', () => {
    const { send, moves } = setup()
    send(at('running'))
    send(at('stopped', 'STOPPED', { state: 'stopped', halted: '面板发来停止' }))
    expect(moves()).toEqual(['running -> stopped'])
  })

  it('重启后的头一帧策略还是 READY：不记；起来以后也没有多余的记录', () => {
    const { send, restart, moves } = setup()
    send(at('running'))
    restart()
    send(at('stopped', 'READY'))
    send(at('running'))
    expect(moves()).toEqual([])
  })

  it('头一帧之后还是 READY 就是没起来：照记', () => {
    const { send, restart, moves } = setup()
    send(at('running'))
    restart()
    send(at('stopped', 'READY'))
    send(at('stopped', 'READY'))
    expect(moves()).toEqual(['running -> stopped'])
  })

  it('运行中途的停止照记，头一帧里已经停了的（不是 READY）也照记', () => {
    const { send, restart, moves } = setup()
    send(at('running'))
    send(at('stopped', 'STOPPED'))
    expect(moves()).toEqual(['running -> stopped'])
    send(at('running'))
    restart()
    send(at('stopped', 'STOPPED'))
    expect(moves().filter((detail) => detail === 'running -> stopped')).toHaveLength(2)
  })
})
