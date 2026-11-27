// SPDX-License-Identifier: AGPL-3.0-only
import { engineSnapshotSchema, type EngineView } from '@katanaview/market/wire/engine'
import { describe, expect, it } from 'vite-plus/test'
import { bridgeFrame } from '../dev/fake-engine.ts'
import { createEventLog, rankEvents } from './events.ts'
import { createHealthRegistry, HEARTBEAT_STALE_MS, LATE_MS, MAX_SAMPLES, percentile, WINDOW_MS } from './health.ts'
import { createMonitor, type AccountConnectionInfo } from './monitor.ts'
import { checkSync } from './sync.ts'

const frame = (overrides: Record<string, unknown> = {}) => engineSnapshotSchema.parse(bridgeFrame(overrides))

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
      engineListener?.({ link: 'connected', url: 'ws://x', snapshot, budgets: {}, receivedAt: now, ...extra }),
  }
}

describe('health registry', () => {
  it('分位用最近邻，没有样本是 null', () => {
    let now = 0
    const registry = createHealthRegistry(() => now)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    expect(registry.get('a')?.latency).toBeNull()
    for (const ms of [10, 20, 30, 40, 100]) registry.latency('a', ms)
    expect(registry.get('a')?.latency).toEqual({ p50: 30, p95: 100, p99: 100, max: 100, lateShare: 0, count: 5 })
    expect(percentile([1, 2, 3, 4], 0.5)).toBe(2)
    now = WINDOW_MS + 1
    expect(registry.get('a')?.latency).toBeNull()
  })

  it('尾部读数：10 条里 2 条 1500 毫秒，p99 与 max 是 1500，晚到占比 0.2（#2415）', () => {
    const registry = createHealthRegistry(() => 0)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    for (const ms of [10, 10, 10, 10, 10, 10, 10, 10, 1500, 1500]) registry.latency('a', ms)
    expect(registry.get('a')?.latency).toMatchObject({ p99: 1500, max: 1500, lateShare: 0.2, count: 10 })
  })

  it('晚到的界线是 LATE_MS（≥ 才算）：全部 999 毫秒晚到占比是 0，正好 1000 算晚到', () => {
    expect(LATE_MS).toBe(1000)
    const registry = createHealthRegistry(() => 0)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    registry.observe('b', { kind: 'connection', name: 'b', state: 'up' })
    for (let i = 0; i < 10; i++) registry.latency('a', 999)
    expect(registry.get('a')?.latency).toMatchObject({ max: 999, lateShare: 0 })
    for (let i = 0; i < 9; i++) registry.latency('b', 5)
    registry.latency('b', 1000)
    expect(registry.get('b')?.latency).toMatchObject({ max: 1000, lateShare: 0.1 })
  })

  it('max 与晚到占比只算窗口里留下的样本：滚出窗口的大值不再算，被挤掉的也不算', () => {
    let now = 0
    const registry = createHealthRegistry(() => now)
    registry.observe('a', { kind: 'connection', name: 'a', state: 'up' })
    registry.latency('a', 5000)
    now = WINDOW_MS + 1
    registry.latency('a', 5)
    expect(registry.get('a')?.latency).toMatchObject({ max: 5, lateShare: 0, count: 1 })
    registry.latency('a', 2000)
    for (let i = 0; i < MAX_SAMPLES; i++) registry.latency('a', 5)
    expect(registry.get('a')?.latency).toMatchObject({ max: 5, lateShare: 0, count: MAX_SAMPLES })
  })

  it('两个数据源分开记：一个全部准时，一个 20% 晚到 1.5 秒', () => {
    const registry = createHealthRegistry(() => 0)
    for (const id of ['source:ontime', 'source:late'])
      registry.observe(id, { kind: 'connection', name: id, state: 'up' })
    for (let i = 0; i < 10; i++) registry.latency('source:ontime', 10)
    for (let i = 0; i < 10; i++) registry.latency('source:late', i < 2 ? 1500 : 10)
    const byId = new Map(registry.snapshot().map((item) => [item.id, item.latency]))
    expect(byId.get('source:ontime')).toMatchObject({ max: 10, lateShare: 0 })
    expect(byId.get('source:late')).toMatchObject({ max: 1500, p99: 1500, lateShare: 0.2 })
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
    const down = monitor.snapshot()
    expect(down.components[0]).toMatchObject({ state: 'down', reason: 'socket closed' })
    expect(down.events[0]).toMatchObject({ code: 'link.down', tier: 'action', needsAction: true, resolvedAt: null })
    setAccounts([{ id: 'okx-demo', link: 'live', connected: true }])
    const up = monitor.snapshot()
    expect(up.events.find((event) => event.code === 'link.down')?.resolvedAt).not.toBeNull()
    expect(up.events.some((event) => event.code === 'link.up')).toBe(true)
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
