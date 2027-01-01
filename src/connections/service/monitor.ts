// SPDX-License-Identifier: AGPL-3.0-only
import {
  decodeAlerts,
  type AlertAction,
  type AlertBook,
  type AlertResult,
  type Message,
  type WatchFault,
} from '@katanaview/alerts'
import type { EngineLockStop } from '@katanaview/market/wire/engine'
import { sharedEndpoint } from '../agent/builtin-chat'
import type { ServiceEndpoint } from './local-service'

// 监控与告警（#1991 M1）：状态与判定都在本机服务里（packages/service/src/monitor/，接口形状见 route.ts 的文件头；服务的包不进前端依赖图，
// 响应的形状在这里自己校验，认不得的整份当作读不到，不拼凑）。页面关着服务照样判定，这里只读现状、发增删改。

/**
 * 多久读一次：起步值（待定，没有实测，#1996），本机往返很快；服务端 5 秒刷新一次状态、引擎每帧都推，读得比它们勤一点。
 * 运行中心的整份现状与价格告警的镜像（alerts-mirror.ts）都用它。
 */
export const MONITOR_POLL_MS = 1000

export type LinkState = 'up' | 'down' | 'unknown'
export type DimensionState = 'ok' | 'degraded' | 'down' | 'unknown'
export const DIMENSIONS = ['market', 'depth', 'trading', 'contract', 'protection', 'recovery'] as const
export type Dimension = (typeof DIMENSIONS)[number]
export type Tier = 'action' | 'notice' | 'record'

export type Percentiles = { p50: number; p95: number; p99: number; count: number }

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
  /** 等用户认领的仓有几条；没有不带。 */
  unclaimed?: number
  health: Component | null
  budget: {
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

export type EmailSecurity = 'ssl' | 'starttls' | 'none'
/** 邮件渠道的设置（#3089）：授权码不回，只回有没有。 */
export type MailView = {
  host: string
  port: number
  security: EmailSecurity
  from: string
  to: string[]
  username?: string
  passwordSet: boolean
}
/** 企业微信智能机器人记下的一个会话（#3104）：单聊是对方的 userid，群是群的 chatid；at 是最近一次有动静的时刻。 */
export type BotChat = { id: string; type: 'single' | 'group'; at: number }
/** 智能机器人长连接的状态（形状同服务的 alerts/wecom-bot.ts 的 BotState）。 */
export type BotState =
  | { kind: 'connecting'; since: number }
  | { kind: 'online'; since: number }
  | { kind: 'auth'; since: number; code: number | null }
  | { kind: 'kicked'; since: number }
  | { kind: 'retrying'; since: number; attempt: number; next: number }
  | { kind: 'stopped'; since: number }
/** 智能机器人渠道的设置：BotID、记下的会话、勾了哪几个；Secret 不回。 */
export type BotView = {
  botId: string
  chats: BotChat[]
  picked: string[]
  /** 会话表满了、又全勾着：新会话不再记下（旧版服务没有这一项）。 */
  full?: boolean
}
/** 添加中的草稿连接：状态与记下的会话。 */
export type BotDraft = { state: BotState; chats: BotChat[] }

export type Destination = {
  id: string
  name: string
  preset: 'feishu' | 'wecom' | 'dingtalk' | 'slack' | 'discord' | 'telegram' | 'json' | 'email' | 'wecom-bot'
  chatId?: string
  enabled: boolean
  host: string | null
  signed: boolean
  mail?: MailView
  bot?: BotView
  /** 智能机器人渠道的连接状态（服务按长连接填）。 */
  botState?: BotState
}
/** 添加邮件渠道的输入；收件人可以是一串（服务按逗号、分号、换行拆）。 */
export type EmailChannelInput = {
  name: string
  host: string
  port: number
  security: EmailSecurity
  from: string
  to: string
  username?: string
  password?: string
}
export type HealthRule = {
  id: string
  name: string
  target: string
  metric: 'errors' | 'latencyP95'
  threshold: number
  tier: Tier
  destinations?: string[]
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
    lockStop: EngineLockStop | null
  } | null
  components: Component[]
  instances: Instance[]
  events: MonitorEvent[]
  alerts: {
    rules: HealthRule[]
    silences: Silence[]
    destinations: Destination[]
    deliveries: Delivery[]
    /** 服务记下的涨跌约定（页面同步过去的外观设置），推送邮件按它上色；旧版服务没有这一项。 */
    updown?: 'intl' | 'cn'
  }
}

/**
 * 页面只读的价格告警镜像（GET /monitor/alerts，形状见 route.ts 的文件头）：book 是服务里的告警簿，escalated 是已升级通知的告警 id，
 * unjudged 是生效中但服务现在没有行情源可盯的告警 id。rev 是内容的指纹，下次读时带上，没变服务回 304。
 */
export type AlertsView = {
  rev: string
  at: number
  book: AlertBook
  escalated: string[]
  unjudged: string[]
  /** 看图上指标、画线的提醒现在为什么没在看（没有的就是在看）。 */
  faults: Record<string, WatchFault>
}

const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : null

/** 告警簿用 decodeAlerts 解（不信任响应形状：认不得的条目丢掉）；顶层字段对不上整份当作读不到。 */
export function parseAlertsView(value: unknown): AlertsView | null {
  if (!isRecord(value) || typeof value.rev !== 'string' || typeof value.at !== 'number') return null
  const escalated = strings(value.escalated)
  const unjudged = strings(value.unjudged)
  if (!escalated || !unjudged || !Array.isArray(value.alerts) || !Array.isArray(value.log)) return null
  return {
    rev: value.rev,
    at: value.at,
    book: decodeAlerts({ alerts: value.alerts, log: value.log }),
    escalated,
    unjudged,
    faults: isRecord(value.faults) ? (value.faults as Record<string, WatchFault>) : {},
  }
}

const isMessage = (value: unknown): value is Message =>
  isRecord(value) && typeof value.id === 'string' && typeof value.message === 'string'

/** 价格告警增删改的回答（AlertResult）：形状对才收。 */
export function parseAlertResult(value: unknown): AlertResult | null {
  if (!isRecord(value) || typeof value.ok !== 'boolean') return null
  if (!value.ok) return isMessage(value.message) ? { ok: false, message: value.message } : null
  return {
    ok: true,
    ...(isMessage(value.message) ? { message: value.message } : {}),
    ...(typeof value.id === 'string' ? { id: value.id } : {}),
  }
}

/** 读告警镜像的结果：changed 是新内容，same 是指纹没变（304），null 是读不到。 */
export type AlertsRead = { kind: 'changed'; view: AlertsView } | { kind: 'same' } | null

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 只验顶层的形状（数组都是数组、必要的字段在）；细节字段读不到时界面按「无数据」写，不在这里补。 */
export function parseMonitor(value: unknown): MonitorView | null {
  if (!isRecord(value) || typeof value.at !== 'number') return null
  if (!Array.isArray(value.components) || !Array.isArray(value.instances) || !Array.isArray(value.events)) return null
  const alerts = value.alerts
  if (
    !isRecord(alerts) ||
    !Array.isArray(alerts.rules) ||
    !Array.isArray(alerts.silences) ||
    !Array.isArray(alerts.destinations) ||
    !Array.isArray(alerts.deliveries)
  )
    return null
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
          ...(init.headers as Record<string, string> | undefined),
        },
      })
    } catch {
      return null
    }
  }
  const write = async (
    path: string,
    method: string,
    body?: unknown,
    idempotencyKey?: string,
  ): Promise<MonitorResult> => {
    const response = await call(path, {
      method,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {}),
    })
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
    /** 价格告警的镜像（比整份 view 轻）：带上次的指纹，没变服务回 304；读不到（没连服务、不是这一版、形状认不得）是 null。 */
    async alerts(rev: string | null): Promise<AlertsRead> {
      const response = await call(rev === null ? '/monitor/alerts' : `/monitor/alerts?rev=${encodeURIComponent(rev)}`)
      if (response?.status === 304) return { kind: 'same' }
      if (!response?.ok) return null
      const view = parseAlertsView(await response.json().catch(() => null))
      return view ? { kind: 'changed', view } : null
    },
    /** 价格告警的增删改（服务端判定，页面关着也触发）：action 同 @katanaview/alerts 的 AlertAction；回答是 AlertResult。 */
    act: (action: AlertAction, idempotencyKey?: string) => write('/monitor/alerts', 'POST', { action }, idempotencyKey),
    addRule: (rule: Omit<HealthRule, 'id'>, idempotencyKey?: string) =>
      write('/monitor/rules', 'POST', rule, idempotencyKey),
    removeRule: (id: string, idempotencyKey?: string) =>
      write(`/monitor/rules/${encodeURIComponent(id)}`, 'DELETE', undefined, idempotencyKey),
    ack: (id: string) => write(`/monitor/ack/${encodeURIComponent(id)}`, 'POST'),
    addSilence: (silence: Omit<Silence, 'id'>) => write('/monitor/silences', 'POST', silence),
    removeSilence: (id: string) => write(`/monitor/silences/${encodeURIComponent(id)}`, 'DELETE'),
    addDestination: (input: {
      name: string
      url: string
      preset: Exclude<Destination['preset'], 'email' | 'wecom-bot'>
      chatId?: string
      secret?: string
    }) => write('/monitor/destinations', 'POST', input),
    /** 添加邮件渠道（#3089）：连接与授权码只存服务的保险箱。 */
    addEmailDestination: (input: EmailChannelInput) => write('/monitor/destinations/email', 'POST', input),
    /** 把外观里的涨跌约定告诉服务：推送邮件的涨跌色跟它。 */
    setUpdown: (updown: 'intl' | 'cn') => write('/monitor/updown', 'POST', { updown }),
    removeDestination: (id: string) => write(`/monitor/destinations/${encodeURIComponent(id)}`, 'DELETE'),
    setDestinationEnabled: (id: string, enabled: boolean) =>
      write(`/monitor/destinations/${encodeURIComponent(id)}/enabled`, 'POST', { enabled }),
    /** 机器人收到过消息的对话，给 Telegram 渠道自动填对话号。 */
    telegramChats: (token: string) => write('/monitor/destinations/telegram-chats', 'POST', { token }),
    testDestination: (id: string) => write(`/monitor/destinations/${encodeURIComponent(id)}/test`, 'POST', {}),
    /** 企业微信智能机器人（#3104）：先连一条草稿（不存），回 {id}。 */
    connectWecomBot: (input: { botId: string; secret: string }) => write('/monitor/wecom-bot/connect', 'POST', input),
    /** 草稿的状态与记下的会话；草稿没了（超时关了、服务重启）是 null。 */
    async wecomBotDraft(id: string): Promise<BotDraft | null> {
      const response = await call(`/monitor/wecom-bot/drafts/${encodeURIComponent(id)}`)
      if (!response?.ok) return null
      const value: unknown = await response.json().catch(() => null)
      return isRecord(value) && isRecord(value.state) && Array.isArray(value.chats) ? (value as BotDraft) : null
    },
    /** 先给勾的会话发测试消息，都发到了才存：回存下的渠道；没发到回 {ok:false, reason}（同邮件渠道） */
    saveWecomBot: (id: string, input: { name: string; picked: string[] }) =>
      write(`/monitor/wecom-bot/drafts/${encodeURIComponent(id)}/save`, 'POST', input),
    cancelWecomBot: (id: string) => write(`/monitor/wecom-bot/drafts/${encodeURIComponent(id)}`, 'DELETE'),
    /** 智能机器人渠道勾哪几个会话收提醒。 */
    setBotChats: (id: string, picked: string[]) =>
      write(`/monitor/destinations/${encodeURIComponent(id)}/chats`, 'POST', { picked }),
    reconnectBot: (id: string) => write(`/monitor/destinations/${encodeURIComponent(id)}/reconnect`, 'POST', {}),
  }
}

export const monitorClient = createMonitorClient()
