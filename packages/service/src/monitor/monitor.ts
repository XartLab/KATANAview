// SPDX-License-Identifier: AGPL-3.0-only
// 监控（#1991 M1）：把连接、数据源、引擎桥的现状接进健康登记（health.ts）与事件流（events.ts），页面开不开都在记。
// 接线只认结构（谁来报由入口传），所以单测里用假的就行；时间一律走注入的时钟。
//
// 报什么、不报什么（不画假数据）：
// - 数据源（SourceInfo）：行情、深度、交易、合约四维从能力声明读（bars+quotes、depth、trading、directory）；保护单、恢复两维服务还没有这个信号，写 unknown。
// - 账户连接：账户通道现状（live、down……）；没接通道的连接写 idle 的原因，不当成断线。
// - 引擎：桥帧新不新（engineFresh）；实例的状态、策略报的错误、策略仓位与账户仓位对不对得上。
// - 延迟：只收真测到的——引擎帧间隔（桥每 0.5 秒推一帧，间隔拉长就是桥慢了）与行情到达延迟（由告警盯盘那一侧报，本机时钟减成交时间）。
//   下单到回报的延迟网关还没有计时点，不报，界面写「无数据」。

import { engineFresh, type EngineHost, type EngineSnapshot, type EngineView } from '@katanaview/market/wire/engine'
import { hasCapability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { textOf } from '@katanaview/market/wire/message'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { createEventLog, type EventLog, type MonitorEvent } from './events.ts'
import {
  createHealthRegistry,
  unknownDimensions,
  type ComponentHealth,
  type Dimensions,
  type HealthRegistry,
} from './health.ts'
import { checkSync, type InstanceSync } from './sync.ts'

/** 刷新一遍状态的间隔：服务的墙钟每 5 秒看一次（桥帧新不新要靠它发现「没有回音」）；起步值，待定（#1996）。 */
export const REFRESH_MS = 5000

/** 账户通道那一侧给的一条连接（okx 管理器的 ConnectionStatus 的子集）。 */
export type AccountConnectionInfo = {
  id: string
  /** live 在线、connecting 正在连、idle 通道没接在它上面、not_configured 没配；别的词（down、rejected、failed……）都按断了算。 */
  link: string
  connected: boolean
  reason?: string
}

export type MonitorInputs = {
  clock: Pick<ServiceClock, 'now' | 'every'>
  sources?: { list(): readonly SourceInfo[]; subscribe(listener: () => void): () => void }
  accounts?: { list(): readonly AccountConnectionInfo[]; watch(listener: () => void): () => void }
  engine?: Pick<EngineHost, 'watch'>
}

export type InstanceRow = {
  id: string
  catalogId: string
  account: string
  symbols: readonly string[]
  state: string
  sync: InstanceSync
  /** 持仓数量合计（桥给的十进制字符串相加，只用来显示与比额度的占用，不入账）。 */
  position: string | null
  health: ComponentHealth | null
  budget: {
    maxPosition: string | null
    maxOrderNotional: string | null
    drawdownStop: string | null
    drawdown: string | null
    /** 回撤占线的比例（0 到 1 以上）；没设线或没算过是 null。显示用的浮点，不参与任何判定。 */
    drawdownUsed: number | null
    riskPaused: boolean
  }
}

export type MonitorSnapshot = {
  at: number
  /** 没配引擎（link off）是 null；配了但没有帧，snapshot 字段为 null。 */
  engine: {
    link: EngineView['link']
    fresh: boolean
    node: string | null
    exec: string | null
    state: string | null
    halted: string | null
    receivedAt: number | null
    lockStop: EngineView['lockStop'] | null
  } | null
  components: ComponentHealth[]
  instances: InstanceRow[]
  events: MonitorEvent[]
}

export type Monitor = {
  health: HealthRegistry
  events: EventLog
  snapshot(): MonitorSnapshot
  /** 行情到达延迟之类由别处测到的样本。 */
  latency(componentId: string, ms: number): void
  /** 立刻按现状刷新一遍（测试与入口用；平时由时钟驱动）。 */
  refresh(): void
  /** 现状变了（引擎来了一帧、连接状态动了、定时刷新过）就通知；规则判定订这个。返回取消订阅。 */
  subscribe(listener: () => void): () => void
  close(): void
}

const sumDecimal = (values: readonly string[]): string | null => {
  if (values.length === 0) return null
  const total = values.reduce((sum, value) => sum + Number(value), 0)
  return Number.isFinite(total) ? String(total) : null
}

function sourceDimensions(info: SourceInfo): Dimensions {
  const reasonOf = (id: 'bars' | 'quotes' | 'depth' | 'trading' | 'directory') => {
    const capability = info.capabilities[id]
    return capability?.reason ? textOf(capability.reason.text) : undefined
  }
  const dimension = (ok: boolean, id: Parameters<typeof reasonOf>[0], down: boolean) => {
    const reason = reasonOf(id)
    return ok
      ? { state: 'ok' as const }
      : { state: down ? ('down' as const) : ('degraded' as const), ...(reason ? { reason } : {}) }
  }
  const bars = hasCapability(info, 'bars')
  const quotes = hasCapability(info, 'quotes')
  const disconnected = info.capabilities.bars?.reason?.code === 'disconnected'
  return {
    ...unknownDimensions(),
    market:
      bars && quotes
        ? { state: 'ok' }
        : bars || quotes
          ? {
              state: 'degraded',
              ...(reasonOf(bars ? 'quotes' : 'bars') ? { reason: reasonOf(bars ? 'quotes' : 'bars')! } : {}),
            }
          : dimension(false, 'bars', disconnected),
    depth: dimension(hasCapability(info, 'depth'), 'depth', false),
    trading: dimension(hasCapability(info, 'trading'), 'trading', false),
    contract: dimension(hasCapability(info, 'directory'), 'directory', false),
  }
}

export function createMonitor(
  inputs: MonitorInputs,
  parts: { health?: HealthRegistry; events?: EventLog } = {},
): Monitor {
  const { clock } = inputs
  const health = parts.health ?? createHealthRegistry(clock.now)
  const events = parts.events ?? createEventLog(clock.now)
  const stops: (() => void)[] = []
  const listeners = new Set<() => void>()
  const changed = () => {
    for (const listener of listeners) listener()
  }

  // ---- 状态变化 → 事件 ----
  const linkEvent = (id: string, name: string, from: string, to: string, reason?: string) => {
    const key = `link.down:${id}`
    if (to === 'down') {
      if (!events.open(key))
        events.append({
          tier: 'action',
          code: 'link.down',
          subject: id,
          detail: `${name}${reason ? `: ${reason}` : ''}`,
          key,
        })
    } else if (to === 'up' && from === 'down') {
      events.resolve(key)
      events.append({ tier: 'notice', code: 'link.up', subject: id, detail: name })
    }
  }
  const observeLink = (
    id: string,
    kind: 'connection' | 'engine',
    name: string,
    state: 'up' | 'down' | 'unknown',
    reason?: string,
    dimensions?: Dimensions,
  ) => {
    const moved = health.observe(id, {
      kind,
      name,
      state,
      ...(reason ? { reason } : {}),
      ...(dimensions ? { dimensions } : {}),
    })
    if (moved) linkEvent(id, name, moved.from, moved.to, reason)
    if (state === 'up') health.beat(id)
  }

  const refreshSources = () => {
    const seen = new Set<string>()
    for (const info of inputs.sources?.list() ?? []) {
      const id = `source:${info.id}`
      seen.add(id)
      const name = textOf(info.name)
      const dimensions = sourceDimensions(info)
      const reason = Object.values(dimensions).find((item) => item.state === 'down' && item.reason)?.reason
      // 没配好（needs_setup）不是故障，是还没用：unknown，不报断线。
      const state =
        info.state === 'needs_setup'
          ? 'unknown'
          : info.state === 'unavailable' || dimensions.market.state === 'down'
            ? 'down'
            : 'up'
      observeLink(id, 'connection', name, state, reason, dimensions)
    }
    for (const account of inputs.accounts?.list() ?? []) {
      const id = `account:${account.id}`
      seen.add(id)
      // 没连上的连接不盯：用户没要它在线（idle、not_configured 都不是断线）。
      const wanted = account.connected && account.link !== 'idle' && account.link !== 'not_configured'
      const state = !wanted
        ? 'unknown'
        : account.link === 'live'
          ? 'up'
          : account.link === 'connecting'
            ? 'unknown'
            : 'down'
      observeLink(id, 'connection', account.id, state, account.reason ?? (state === 'down' ? account.link : undefined))
    }
    for (const component of health.snapshot())
      if (component.kind === 'connection' && !seen.has(component.id)) health.forget(component.id)
  }

  // ---- 引擎 ----
  let view: EngineView | null = null
  let lastFrameAt: number | null = null
  const errorsSeen = new Map<string, number>()

  const instanceKey = (id: string) => `instance:${id}`

  const refreshEngine = () => {
    if (!view || view.link === 'off') {
      health.forget('engine')
      return
    }
    const now = clock.now()
    const fresh = engineFresh(view, now)
    const state = view.link === 'connecting' && view.receivedAt === null ? 'unknown' : fresh ? 'up' : 'down'
    observeLink(
      'engine',
      'engine',
      'engine',
      state,
      state === 'down' ? (view.message ?? 'no frame from the engine bridge') : undefined,
    )
    const snapshot = view.snapshot
    if (!snapshot || !fresh) return
    health.beat('engine')
    observeInstances(snapshot)
  }

  const observeInstances = (snapshot: EngineSnapshot) => {
    const ids = new Set<string>()
    const syncs = new Map(checkSync(snapshot).map((item) => [item.instanceId, item]))
    for (const instance of snapshot.instances) {
      const id = instanceKey(instance.id)
      ids.add(id)
      // 挂载失败（k-atana #3553）按异常处理并带原因；挂载中还不是健康运行（unknown）；已取消是用户自己取消的，不算异常。
      const down = instance.state === 'error' || instance.state === 'risk_paused' || instance.state === 'failed'
      const before = health.get(id)?.detail
      health.observe(id, {
        kind: 'instance',
        name: instance.id,
        state: down ? 'down' : instance.state === 'attaching' ? 'unknown' : 'up',
        detail: instance.state,
        ...(down ? { reason: instance.state === 'failed' ? (instance.reason ?? instance.state) : instance.state } : {}),
      })
      health.beat(id)
      if (before !== instance.state) {
        if (instance.state === 'error') {
          health.fail(id, 'instance entered error state')
          events.append({
            tier: 'action',
            code: 'instance.error',
            subject: instance.id,
            detail: 'instance state: error',
            key: `instance.error:${instance.id}`,
          })
        } else if (instance.state === 'failed') {
          const why = instance.reason ?? 'no reason reported'
          health.fail(id, `attach failed: ${why}`)
          // 同名同时只留一条有效告警：上一条没解除就不再叠。
          if (!events.open(`instance.attachFailed:${instance.id}`))
            events.append({
              tier: 'action',
              code: 'instance.attachFailed',
              subject: instance.id,
              detail: why,
              key: `instance.attachFailed:${instance.id}`,
            })
        } else if (instance.state === 'risk_paused') {
          events.append({
            tier: 'action',
            code: 'instance.riskPaused',
            subject: instance.id,
            detail: `drawdown reached the line`,
            key: `instance.riskPaused:${instance.id}`,
          })
        } else if (before !== undefined) {
          events.resolve(`instance.error:${instance.id}`)
          events.resolve(`instance.riskPaused:${instance.id}`)
          events.resolve(`instance.attachFailed:${instance.id}`)
          events.append({
            tier:
              instance.state === 'stopped' || instance.state === 'paused' || instance.state === 'cancelled'
                ? 'notice'
                : 'record',
            code: 'instance.state',
            subject: instance.id,
            detail: `${before} -> ${instance.state}`,
          })
        }
      }
      const sync = syncs.get(instance.id)
      const syncKey = `instance.unsynced:${instance.id}`
      if (sync?.state === 'unsynced' && !events.open(syncKey))
        events.append({
          tier: 'action',
          code: 'instance.unsynced',
          subject: instance.id,
          detail: sync.detail ?? '',
          key: syncKey,
        })
      else if (sync?.state !== 'unsynced') events.resolve(syncKey)
      // 策略报的错：每个策略的错误数涨了几个就记几次（桥的 errors 是累积的列表，最多 100 条；变短当作清空重来）。
      for (const strategy of snapshot.strategies) {
        if (!(strategy.strategyId.includes(instance.id) || instance.symbols.includes(strategy.instrumentId))) continue
        const key = `${instance.id}|${strategy.strategyId}`
        const known = errorsSeen.get(key)
        const count = strategy.errors.length
        errorsSeen.set(key, count)
        if (known === undefined || count <= known) continue
        for (const message of strategy.errors.slice(known)) {
          health.fail(id, message)
          events.append({
            tier: 'notice',
            code: 'instance.error.report',
            subject: instance.id,
            detail: message.slice(0, 300),
          })
        }
      }
    }
    for (const component of health.snapshot())
      if (component.kind === 'instance' && !ids.has(component.id)) {
        // 实例从快照里没了（被删、被移除）：它挂着的告警跟着解除，不然会一直亮着；同名再来是新的一条。
        const name = component.name
        events.resolve(`instance.error:${name}`)
        events.resolve(`instance.riskPaused:${name}`)
        events.resolve(`instance.attachFailed:${name}`)
        health.forget(component.id)
      }
  }

  if (inputs.engine) {
    stops.push(
      inputs.engine.watch((next) => {
        if (next.receivedAt !== null && next.receivedAt !== view?.receivedAt) {
          if (lastFrameAt !== null) health.latency('engine', next.receivedAt - lastFrameAt)
          lastFrameAt = next.receivedAt
        }
        view = next
        refreshEngine()
        changed()
      }),
    )
  }
  const refreshAndTell = () => {
    refreshSources()
    changed()
  }
  if (inputs.sources) stops.push(inputs.sources.subscribe(refreshAndTell))
  if (inputs.accounts) stops.push(inputs.accounts.watch(refreshAndTell))
  const refresh = () => {
    refreshSources()
    refreshEngine()
    changed()
  }
  stops.push(clock.every(REFRESH_MS, refresh))
  refresh()

  return {
    health,
    events,
    latency: (componentId, ms) => health.latency(componentId, ms),
    refresh,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    snapshot() {
      const now = clock.now()
      const components = health.snapshot().filter((item) => item.kind !== 'instance')
      const frame = view?.snapshot ?? null
      const instances: InstanceRow[] = (frame?.instances ?? []).map((instance) => {
        const budgetState = view?.budgets[instance.id]
        const budget = budgetState?.budget ?? null
        const drawdown = budgetState?.drawdown ?? null
        const line = budget ? String(budget.drawdownStop) : null
        const used = line !== null && drawdown !== null && Number(line) > 0 ? Number(drawdown) / Number(line) : null
        const positions = frame!.positions.filter(
          (position) => instance.symbols.includes(position.instrumentId) && Number(position.quantity) > 0,
        )
        return {
          id: instance.id,
          catalogId: instance.catalogId,
          account: instance.account,
          symbols: instance.symbols,
          state: instance.state,
          sync: checkSync(frame!).find((item) => item.instanceId === instance.id) ?? {
            instanceId: instance.id,
            state: 'unknown',
          },
          position: sumDecimal(positions.map((position) => position.quantity)),
          health: health.get(instanceKey(instance.id)),
          budget: {
            maxPosition: budget ? String(budget.maxPosition) : null,
            maxOrderNotional: budget ? String(budget.maxOrderNotional) : null,
            drawdownStop: line,
            drawdown,
            drawdownUsed: used !== null && Number.isFinite(used) ? used : null,
            riskPaused: budgetState?.riskPaused != null,
          },
        }
      })
      return {
        at: now,
        engine:
          !view || view.link === 'off'
            ? null
            : {
                link: view.link,
                fresh: engineFresh(view, now),
                node: frame?.engine.node ?? null,
                exec: frame?.engine.exec ?? null,
                state: frame?.engine.state ?? null,
                halted: frame?.engine.halted ?? null,
                receivedAt: view.receivedAt,
                lockStop: view.lockStop ?? null,
              },
        components,
        instances,
        events: events.list(),
      }
    },
    close() {
      for (const stop of stops.splice(0)) stop()
    },
  }
}
