// SPDX-License-Identifier: AGPL-3.0-only
import { sharedEndpoint } from './builtin-chat'
import type { ServiceEndpoint } from './local-service'

// KATANA 自己的收件箱（#1915 第四刀）：条目存在本机服务里（packages/service/src/inbox/，接口形状见 route.ts 的文件头；
// 服务的包不进前端依赖图，响应的形状在这里自己校验）。已读状态记在服务这一边，不写回任何来源。
// 概念照 OpenAlice 的收件箱（TraderAlice/OpenAlice 89f6eed 的 src/core/inbox-store.ts，AGPL-3.0，2026-11-14 读取）：
// 一条是发布时定稿的 Markdown 报告；出处分 interactive（有人看着的会话，能跳回去）、headless（无人值守的运行）、manual；按 before 往旧翻页，带未读数。
// 来源可插拔：来源是一个 id 加一个往收件箱发的函数（InboxSource）；服务自己的任务（仓库回补）在服务里直接发，其余来源在页面里发：
// OpenAlice 的收件箱（inbox-alice.ts）、价格告警（main.tsx 的 onFire）。无人值守的运行（第五刀）与回放 / 回测跑完（还没有这件事）接同一个口。

export type InboxOrigin = {
  kind: 'interactive' | 'headless' | 'manual'
  sessionId?: string
  workspaceId?: string
  runId?: string
}

/**
 * 条目的结构化要点（#2847，形状同 packages/service/src/inbox/store.ts 的 InboxFacts）：看板「监控通知」格按它认事件类型、联动品种、写要点数值，
 * 不拆给人读的正文。kind 是来源自己的事件码（A 股异动是 cn.limit_up 这类，@katanaview/market/cn-watch 的 CN_WATCH_CODES；价格告警是 FACT_ALERT_PRICE）。
 */
export type InboxFacts = {
  kind: string
  /** 品种引用（600519.XSHG）或板块代码。 */
  subject: string
  name?: string
  price?: number
  /** 涨跌幅（%）。 */
  changePercent?: number
  /** 一句话的要点（价格告警写条件，如「上穿 12.30」）。 */
  detail?: string
  /** 方向（价格告警按条件定）；没有是中性。 */
  direction?: 'up' | 'down'
}

/** 价格告警触发的事件码（facts.kind）。 */
export const FACT_ALERT_PRICE = 'alert.price'

export type InboxEntry = {
  id: string
  ts: number
  source: string
  title?: string
  body: string
  files: readonly string[]
  readAt: number | null
  origin: InboxOrigin
  facts?: InboxFacts
}

export type InboxInput = {
  source: string
  title?: string
  body: string
  files?: readonly string[]
  origin?: InboxOrigin
  /** 同来源同 key 只收一次。 */
  key?: string
  /** 条目的时间（毫秒）；不给是现在。 */
  ts?: number
  facts?: InboxFacts
}

export type InboxSourceCount = { source: string; count: number; unread: number }
export type InboxPage = {
  entries: readonly InboxEntry[]
  hasMore: boolean
  unreadCount: number
  sources: readonly InboxSourceCount[]
}

/** 来源：往收件箱发条目的东西。start 开始发（返回停止函数）；publish 是 InboxClient.publish。第五刀的无人值守运行、以后的回放 / 回测跑完照这个形状接。 */
export type InboxSource = {
  id: string
  start(publish: (input: InboxInput) => Promise<boolean>): () => void
}

/** 内置来源的 id：界面的筛选条与标签按它认。 */
export const SOURCE_OPENALICE = 'openalice'
export const SOURCE_SERVICE = 'service'
export const SOURCE_ALERTS = 'alerts'
/** A 股盘中异动（涨停、炸板、回封、快速拉升、板块异动，#2236）；本机服务写，同 packages/service/src/watch/cn-watch.ts 的 CN_WATCH_SOURCE。 */
export const SOURCE_CN_WATCH = 'cn-watch'
/** 无人值守任务（#1915 第五刀）的报告。 */
export const SOURCE_TASKS = 'tasks'

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const nonEmpty = (value: unknown): string | undefined => (typeof value === 'string' && value !== '' ? value : undefined)

const finite = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? value : undefined

/** 结构化要点：kind 与 subject 缺一个就当没有；别的字段形状不对的只丢那一项（服务收的时候已经校验过，这里只防旧版或别的实现）。 */
export function parseFacts(value: unknown): InboxFacts | undefined {
  if (!isRecord(value)) return undefined
  const kind = nonEmpty(value.kind)
  const subject = nonEmpty(value.subject)
  if (!kind || !subject) return undefined
  const name = nonEmpty(value.name)
  const detail = nonEmpty(value.detail)
  const price = finite(value.price)
  const changePercent = finite(value.changePercent)
  const direction = value.direction === 'up' || value.direction === 'down' ? value.direction : undefined
  return {
    kind,
    subject,
    ...(name ? { name } : {}),
    ...(price === undefined ? {} : { price }),
    ...(changePercent === undefined ? {} : { changePercent }),
    ...(detail ? { detail } : {}),
    ...(direction ? { direction } : {}),
  }
}

/** 一条：id、ts、source、body 缺一个就不认（不编）。 */
export function parseEntry(value: unknown): InboxEntry | null {
  if (!isRecord(value)) return null
  const id = nonEmpty(value.id)
  const source = nonEmpty(value.source)
  if (!id || !source || typeof value.ts !== 'number' || typeof value.body !== 'string') return null
  const origin = isRecord(value.origin) ? value.origin : {}
  const kind = origin.kind === 'interactive' || origin.kind === 'headless' ? origin.kind : 'manual'
  const title = nonEmpty(value.title)
  const sessionId = nonEmpty(origin.sessionId)
  const workspaceId = nonEmpty(origin.workspaceId)
  const runId = nonEmpty(origin.runId)
  const facts = parseFacts(value.facts)
  return {
    id,
    ts: value.ts,
    source,
    ...(title ? { title } : {}),
    body: value.body,
    files: Array.isArray(value.files) ? value.files.filter((file): file is string => typeof file === 'string') : [],
    readAt: typeof value.readAt === 'number' ? value.readAt : null,
    origin: {
      kind,
      ...(sessionId ? { sessionId } : {}),
      ...(workspaceId ? { workspaceId } : {}),
      ...(runId ? { runId } : {}),
    },
    ...(facts ? { facts } : {}),
  }
}

export function parsePage(value: unknown): InboxPage | null {
  if (!isRecord(value) || !Array.isArray(value.entries) || typeof value.unreadCount !== 'number') return null
  return {
    entries: value.entries.flatMap((entry) => parseEntry(entry) ?? []),
    hasMore: value.hasMore === true,
    unreadCount: value.unreadCount,
    sources: Array.isArray(value.sources)
      ? value.sources.flatMap((row) =>
          isRecord(row) && typeof row.source === 'string' && typeof row.count === 'number'
            ? [{ source: row.source, count: row.count, unread: typeof row.unread === 'number' ? row.unread : 0 }]
            : [],
        )
      : [],
  }
}

export function createInboxClient(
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
  const post = (path: string, body?: unknown) =>
    call(path, { method: 'POST', body: JSON.stringify(body ?? {}) }).then((res) => res?.ok === true)
  return {
    /** 读不到（没连服务、服务不是这一版）是 null。 */
    async list(options: { limit?: number; before?: string; source?: string } = {}): Promise<InboxPage | null> {
      const query = new URLSearchParams()
      if (options.limit !== undefined) query.set('limit', String(options.limit))
      if (options.before) query.set('before', options.before)
      if (options.source) query.set('source', options.source)
      const res = await call(`/inbox?${query}`)
      return res?.ok ? parsePage(await res.json().catch(() => null)) : null
    },
    /** 发一条；没发成（没连服务）是 false。 */
    publish: (input: InboxInput): Promise<boolean> => post('/inbox', input),
    markRead: (id: string): Promise<boolean> => post(`/inbox/${encodeURIComponent(id)}/read`),
    markUnread: (id: string): Promise<boolean> => post(`/inbox/${encodeURIComponent(id)}/unread`),
    markAllRead: (source?: string): Promise<boolean> => post('/inbox/read-all', source ? { source } : {}),
  }
}

export const inboxClient = createInboxClient()
