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

import {
  engineFresh,
  shownInstanceState,
  type EngineHost,
  type EngineSnapshot,
  type EngineView,
} from '@katanaview/market/wire/engine'
import { hasCapability, type SourceInfo } from '@katanaview/market/wire/protocol'
import { textOf } from '@katanaview/market/wire/message'
import { subtractDecimal } from '@katanaview/market/wire/engine-amount'
import { type ServiceClock } from '@katanaview/market/wire/clock'
import { createEventLog, type EventLog, type MonitorEvent } from './events.ts'
import {
  createHealthRegistry,
  unknownDimensions,
  type ComponentHealth,
  type Dimensions,
  type HealthRegistry,
} from './health.ts'
import { belongsTo, checkSync, type InstanceSync } from './sync.ts'

/** 刷新一遍状态的间隔：服务的墙钟每 5 秒看一次（桥帧新不新要靠它发现「没有回音」）；起步值，待定（#1996）。 */
export const REFRESH_MS = 5000

/**
 * 连接断满这么久才记「断线」，之前就恢复的两条都不记（照 Grafana 告警规则的 pending period）。状态灯不等，断了马上变。
 * 起步值：2026-12-30 本机两天的 OKX 行情断线 289 次，一半 3.5 秒内恢复，超过 30 秒的 2 次。
 */
export const LINK_GRACE_MS = 30_000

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

/** 引擎提醒的种类归成几类标题。 */
function noticeCode(kind: string, severity: string): string {
  if (kind === 'engine.fill') return severity === 'alert' ? 'engine.stop' : 'engine.fill'
  if (kind === 'engine.downtime_stop') return 'engine.stop'
  if (kind === 'engine.engine_exited') return 'engine.restart'
  return severity === 'alert' ? 'engine.alert' : 'engine.report'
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
  unclaimed?: number
  health: ComponentHealth | null
  budget: {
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
    } else if (to === 'up' && (from === 'down' || events.open(key))) {
      // 断线后先停用（unknown）再连上，也算恢复：看有没有没解除的断线，不只看上一个状态。
      events.resolve(key)
      events.append({ tier: 'notice', code: 'link.up', subject: id, detail: name })
    }
  }
  const downSince = new Map<string, number>()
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
    if (kind === 'engine') {
      if (moved) linkEvent(id, name, moved.from, moved.to, reason)
    } else if (state === 'down') {
      // 重连途中会短暂变成 unknown（connecting），不重新计时；连上才清。
      const since = downSince.get(id) ?? clock.now()
      downSince.set(id, since)
      if (clock.now() - since >= LINK_GRACE_MS) linkEvent(id, name, 'up', 'down', reason)
    } else if (state === 'up') {
      downSince.delete(id)
      linkEvent(id, name, 'unknown', 'up')
    }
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
      if (component.kind === 'connection' && !seen.has(component.id)) {
        health.forget(component.id)
        downSince.delete(component.id)
      }
  }

  // ---- 引擎 ----
  let view: EngineView | null = null
  let lastFrameAt: number | null = null
  const errorsSeen = new Map<string, number>()
  // 引擎提醒（k-atana#3881）：只转服务起来之后发生的，每条只转一次；重连时引擎会把旧的再带一遍。
  const startedAt = clock.now()
  const noticesSeen = new Set<string>()
  const observeNotices = (snapshot: EngineSnapshot) => {
    for (const notice of snapshot.engine.notices ?? []) {
      if (notice.at < startedAt || noticesSeen.has(notice.id)) continue
      noticesSeen.add(notice.id)
      events.append({
        // 只给面板看：手机由引擎的看护进程发（面板关着也要发），这里记 notice，路由不推，免得发两遍
        tier: 'notice',
        code: noticeCode(notice.kind, notice.severity),
        subject: notice.title,
        detail: notice.body.slice(0, 300),
        ref: notice.id,
        at: notice.at,
      })
    }
  }

  const instanceKey = (id: string) => `instance:${id}`

  /** 这条连接的头一帧的接收时刻；还没收到是 null。 */
  let firstFrameAt: number | null = null

  const refreshEngine = () => {
    if (view?.link !== 'connected' || !view.snapshot) firstFrameAt = null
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
    observeNotices(snapshot)
    firstFrameAt ??= view.receivedAt
    // 节点退出前的最后一帧（engine.state stopped 而没有 halted）把实例都报成停了，没人停它们：不记实例状态，
    // 引擎走了由断线那一条说。面板发停止的有 halted，照记。
    if (snapshot.engine.state === 'stopped' && !snapshot.engine.halted) return
    observeInstances(snapshot, view.receivedAt === firstFrameAt)
  }

  const observeInstances = (snapshot: EngineSnapshot, starting: boolean) => {
    const ids = new Set<string>()
    const syncs = new Map(checkSync(snapshot).map((item) => [item.instanceId, item]))
    for (const instance of snapshot.instances) {
      const id = instanceKey(instance.id)
      ids.add(id)
      // 节点起来的头一帧，策略还没开跑（全是 READY）就被报成 stopped：这一帧不算数。下一帧还是这样就是没起来，照记。
      const rows = snapshot.strategies.filter((strategy) => belongsTo(instance, strategy))
      if (starting && instance.state === 'stopped' && rows.length > 0 && rows.every((row) => row.state === 'READY'))
        continue
      // 回撤线锁着（引擎只许减仓，实例状态不变）按「风控暂停」记：健康组件报停、发 instance.riskPaused。
      const shown = shownInstanceState(instance)
      const down = shown === 'error' || shown === 'risk_paused'
      const before = health.get(id)?.detail
      health.observe(id, {
        kind: 'instance',
        name: instance.id,
        state: down ? 'down' : 'up',
        detail: shown,
        ...(down ? { reason: shown } : {}),
      })
      health.beat(id)
      if (before !== shown) {
        if (shown === 'error') {
          health.fail(id, 'instance entered error state')
          events.append({
            tier: 'action',
            code: 'instance.error',
            subject: instance.id,
            detail: 'instance state: error',
            key: `instance.error:${instance.id}`,
          })
        } else if (shown === 'risk_paused') {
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
          events.append({
            tier: shown === 'stopped' || shown === 'paused' ? 'notice' : 'record',
            code: 'instance.state',
            subject: instance.id,
            detail: `${before} -> ${shown}`,
          })
        }
      }
      const sync = syncs.get(instance.id)
      const syncKey = `instance.unsynced:${instance.id}`
      // 只有真的对上了才解除；这一帧认不出策略不等于恢复。已经停了、名下也没仓的除外，它不会再有策略可对。
      const settled =
        sync?.state === 'synced' ||
        (instance.state === 'stopped' &&
          !snapshot.positions.some((position) => belongsTo(instance, position) && Number(position.quantity) > 0))
      if (settled) events.resolve(syncKey)
      else if (sync?.state === 'unsynced' && !events.open(syncKey))
        events.append({
          tier: 'action',
          code: 'instance.unsynced',
          subject: instance.id,
          detail: sync.detail ?? '',
          key: syncKey,
        })
      // 策略报的错：每个策略的错误数涨了几个就记几次（桥的 errors 是累积的列表，最多 100 条；变短当作清空重来）。
      for (const strategy of snapshot.strategies) {
        if (!belongsTo(instance, strategy)) continue
        const key = `${strategy.strategyId}|${strategy.instrumentId}`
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
        health.forget(component.id)
        // 实例删了，它的告警没有对象了；留下的仓由运行中心的余仓列表接着提示。
        for (const code of ['instance.error', 'instance.riskPaused', 'instance.unsynced'])
          events.resolve(`${code}:${component.name}`)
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
        // 回撤线和盈亏都是引擎快照里的；「回撤占线」只为显示，高点减现值。
        const own = instance.drawdown
        const line = own?.stop ?? null
        const drawdown = own?.peakPnl != null && own.pnl != null ? subtractDecimal(own.peakPnl, own.pnl) : null
        const used = line !== null && drawdown !== null && Number(line) > 0 ? Number(drawdown) / Number(line) : null
        const positions = frame!.positions.filter(
          (position) => belongsTo(instance, position) && Number(position.quantity) > 0,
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
          // 认不出来源、等用户认领的仓有几条；没有不带这个键。启动页的交班摘要要用。
          ...(instance.unclaimed?.length ? { unclaimed: instance.unclaimed.length } : {}),
          health: health.get(instanceKey(instance.id)),
          budget: {
            drawdownStop: line,
            drawdown,
            drawdownUsed: used !== null && Number.isFinite(used) ? used : null,
            riskPaused: own?.tripped === true,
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
