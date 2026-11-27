// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from './builtin-chat'
import type { ServiceEndpoint } from './local-service'

// 监控与告警（#1991 M1）：状态与判定都在本机服务里（packages/service/src/monitor/，接口形状见 route.ts 的文件头；服务的包不进前端依赖图，
// 响应的形状在这里自己校验，认不得的整份当作读不到，不拼凑）。页面关着服务照样判定，这里只读现状、发增删改。

export type LinkState = 'up' | 'down' | 'unknown'
export type DimensionState = 'ok' | 'degraded' | 'down' | 'unknown'
export const DIMENSIONS = ['market', 'depth', 'trading', 'contract', 'protection', 'recovery'] as const
export type Dimension = (typeof DIMENSIONS)[number]
export type Tier = 'action' | 'notice' | 'record'

/** 窗口内延迟读数（毫秒）；max 与 lateShare 只算服务端窗口里留下的样本，样本被挤掉时偏小（count 是样本数）；lateShare 是 ≥ 1 秒才到的占比，0 到 1。 */
export type Percentiles = { p50: number; p95: number; p99: number; max: number; lateShare: number; count: number }

export type Component = {
  id: string
  kind: 'connection' | 'engine' | 'instance'
  name: string
  state: LinkState
  stale: boolean
  reason?: string
  detail?: string
  dimensions: Record<Dimension, { state: DimensionState; reason?: string }>
  since: number
  lastBeatAt: number | null
  latency: Percentiles | null
  errors: { count: number; perMinute: number; last: string | null; total: number }
}

export type SyncState = 'synced' | 'unsynced' | 'unknown'

export type Instance = {
  id: string
  catalogId: string
  account: string
  symbols: string[]
  state: string
  sync: { state: SyncState; detail?: string }
  position: string | null
  health: Component | null
  budget: {
    maxPosition: string | null
    maxOrderNotional: string | null
    drawdownStop: string | null
    drawdown: string | null
    drawdownUsed: number | null
    riskPaused: boolean
  }
}

export type MonitorEvent = {
  id: string
  at: number
  tier: Tier
  needsAction: boolean
  code: string
  subject: string
  detail: string
  key?: string
  resolvedAt: number | null
}

export type Destination = {
  id: string
  name: string
  preset: 'feishu' | 'discord' | 'telegram' | 'json'
  chatId?: string
  enabled: boolean
  host: string | null
}
export type HealthRule = {
  id: string
  name: string
  target: string
  metric: 'errors' | 'latencyP95' | 'latencyP99' | 'lateShare'
  threshold: number
  tier: Tier
}
export type Silence = { id: string; from: number; to: number; code?: string; subject?: string; note: string }
export type Delivery = {
  at: number
  destination: string
  ok: boolean
  reason?: string
  code: string
  count: number
  escalated: boolean
  /** 涉及的触发编号（价格提醒日志条目的 id）。 */
  refs: string[]
}

export type MonitorView = {
  at: number
  engine: {
    link: 'connecting' | 'connected' | 'off'
    fresh: boolean
    node: string | null
    exec: string | null
    state: string | null
    halted: string | null
    receivedAt: number | null
    lockStop: { at: number; ok: boolean; message?: string } | null
  } | null
  components: Component[]
  instances: Instance[]
  events: MonitorEvent[]
  alerts: {
    prices: { alerts: unknown[]; log: unknown[] }
    rules: HealthRule[]
    silences: Silence[]
    destinations: Destination[]
    deliveries: Delivery[]
    /** 已升级通知（推送后 15 分钟没人确认）的价格告警 id。 */
    escalated: string[]
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)

/** 延迟读数：没有样本是 null；有就六个数都要在（少了 max 或 lateShare 是旧版服务，整份当读不到，不拿旧数据拼，#2415）。 */
const validLatency = (value: unknown): boolean =>
  value === null ||
  (isRecord(value) &&
    ['p50', 'p95', 'p99', 'max', 'lateShare', 'count'].every((key) => isNumber(value[key])) &&
    (value.lateShare as number) >= 0 &&
    (value.lateShare as number) <= 1)

const validComponent = (value: unknown): boolean => isRecord(value) && validLatency(value.latency)
const validInstance = (value: unknown): boolean =>
  isRecord(value) && (value.health == null || validComponent(value.health))

/** 验顶层的形状（数组都是数组、必要的字段在）与延迟读数的六个数；别的细节字段读不到时界面按「无数据」写，不在这里补。 */
export function parseMonitor(value: unknown): MonitorView | null {
  if (!isRecord(value) || typeof value.at !== 'number') return null
  if (!Array.isArray(value.components) || !Array.isArray(value.instances) || !Array.isArray(value.events)) return null
  const alerts = value.alerts
  if (
    !isRecord(alerts) ||
    !Array.isArray(alerts.rules) ||
    !Array.isArray(alerts.silences) ||
    !Array.isArray(alerts.destinations) ||
    !Array.isArray(alerts.deliveries) ||
    !Array.isArray(alerts.escalated)
  )
    return null
  if (!value.components.every(validComponent) || !value.instances.every(validInstance)) return null
  return value as unknown as MonitorView
}

export type MonitorResult<T = unknown> = { ok: true; value: T } | { ok: false; error: string }

export function createMonitorClient(
  endpoint: () => Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const call = async (path: string, init: RequestInit = {}): Promise<Response | null> => {
    const at = await endpoint()
    if (!at) return null
    try {
      return await fetchImpl(`${at.url}${path}`, {
        ...init,
        headers: {
          Authorization: `Bearer ${at.token}`,
          ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
      })
    } catch {
      return null
    }
  }
  const write = async (path: string, method: string, body?: unknown): Promise<MonitorResult> => {
    const response = await call(path, { method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!response) return { ok: false, error: 'offline' }
    const parsed: unknown = await response.json().catch(() => null)
    if (response.ok) return { ok: true, value: parsed }
    return {
      ok: false,
      error: isRecord(parsed) && typeof parsed.error === 'string' ? parsed.error : `http ${response.status}`,
    }
  }
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async view(): Promise<MonitorView | null> {
      const response = await call('/monitor')
      return response?.ok ? parseMonitor(await response.json().catch(() => null)) : null
    },
    /**
     * 开屏页交班（#2353）要分清「读不到」与「这个服务没有监控」：服务回 404（没装配监控、或这个范围没有，如测试车道）是后者，
     * 那里没有策略实例可报，回 'absent'；读不到（没连服务、别的错误码、形状认不得）是 null。
     */
    async viewOrAbsent(): Promise<MonitorView | 'absent' | null> {
      const response = await call('/monitor')
      if (response?.status === 404) return 'absent'
      return response?.ok ? parseMonitor(await response.json().catch(() => null)) : null
    },
    /** 价格告警的增删改（服务端判定，页面关着也触发）：action 同 @katanaview/alerts 的 AlertAction。 */
    act: (action: Record<string, unknown>) => write('/monitor/alerts', 'POST', { action }),
    addRule: (rule: Omit<HealthRule, 'id'>) => write('/monitor/rules', 'POST', rule),
    removeRule: (id: string) => write(`/monitor/rules/${encodeURIComponent(id)}`, 'DELETE'),
    ack: (id: string) => write(`/monitor/ack/${encodeURIComponent(id)}`, 'POST'),
    addSilence: (silence: Omit<Silence, 'id'>) => write('/monitor/silences', 'POST', silence),
    removeSilence: (id: string) => write(`/monitor/silences/${encodeURIComponent(id)}`, 'DELETE'),
    addDestination: (input: { name: string; url: string; preset: Destination['preset']; chatId?: string }) =>
      write('/monitor/destinations', 'POST', input),
    removeDestination: (id: string) => write(`/monitor/destinations/${encodeURIComponent(id)}`, 'DELETE'),
    setDestinationEnabled: (id: string, enabled: boolean) =>
      write(`/monitor/destinations/${encodeURIComponent(id)}/enabled`, 'POST', { enabled }),
    testDestination: (id: string) => write(`/monitor/destinations/${encodeURIComponent(id)}/test`, 'POST', {}),
  }
}

export const monitorClient = createMonitorClient()
