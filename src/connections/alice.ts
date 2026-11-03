// SPDX-License-Identifier: AGPL-3.0-only
// OpenAlice 的 Web 对话接口（决策记录 0011、#181）。照 OpenAlice 的 docs/web-conversation-surface.md 与它浏览器端的
// api.ts 写的客户端（2233admin/OpenAlice master，2026-10-10 读；它是 AGPL-3.0，这里只照接口，不抄代码）：
// - 新对话：POST /api/workspaces/quick-chat { prompt, surface: 'webpi' }，复用或新建它的 Chat 工作区、开一个会话。
// - 一个会话的快照：GET …/sessions/:sid/web?revision=，没变回 { unchanged: true }；prompt / abort / respond 回新的快照；
//   进程没在跑时 POST …/web/open 重开（同一个原生会话）。
// - 只连本机：OpenAlice 对 loopback、来源是 localhost 的请求不要登录；远程要登录 cookie，跨站带不过去，等用到再做。
// 收件箱（#662，决策记录 0037 的「宿主」、0038）：照 TraderAlice/OpenAlice master 57b2f81（2026-10-22 提交，0.95.0-beta，
// 2026-10-26 读）的 src/webui/routes/inbox.ts、src/core/inbox-store.ts 与 ui/src/api/inbox.ts：
// - GET /api/inbox/history?limit=&before=&workspaceId= → { entries, hasMore, unreadCount }，新的在前；before 是一条的 id，取它之前（更旧）的。
// - 一条：id、ts、workspaceId、workspaceLabel?、body（Markdown，发布时定稿）、fileRevisions?、readAt?、origin?。
//   跟 #662 写的不一样的以源码为准：正文字段是 body，不是 comments；没有 docs 字段，引用的文件写在 body 里，
//   由 GET /api/inbox/:id/files 列出（path、available、href）。
// - origin.kind 是 interactive（有人看着的会话，带 sessionId，和 Web 对话接口的会话 id 是同一个）、headless（无人值守的运行，带 runId）或 manual。
// 不碰 React 与 DOM；模拟 Agent（alice-sim.ts）实现同一个接口。

import { log } from '../logging/log'

export type AliceContentPart =
  | { type: 'text'; text: string }
  | { type: 'thinking'; thinking: string }
  | { type: 'toolCall'; id: string; name: string; arguments: unknown }
  | { type: 'data'; value: unknown }

export type AliceMessage =
  | { role: 'user'; content: readonly AliceContentPart[] | string; timestamp?: number }
  | { role: 'assistant'; content: readonly AliceContentPart[]; timestamp?: number }
  | {
      role: 'toolResult'
      toolCallId: string
      toolName: string
      content: readonly AliceContentPart[] | string
      isError: boolean
      timestamp?: number
    }
  | { role: 'notice'; text: string; timestamp?: number }
  | { role: 'unknown'; value: unknown; timestamp?: number }

export type AliceRequestOption = { id: string; label: string; tone: 'allow' | 'deny' | 'neutral' }

/** Agent 自己答不了、要人回答的：工具权限或提问。选项照它给的原样画，按选项 id 回答，不自己编选项。 */
export type AliceRequest = {
  id: string
  kind: 'permission' | 'question'
  allowText?: boolean
  secret?: boolean
  title: string
  description?: string
  tool?: { name: string; input: unknown }
  options: readonly AliceRequestOption[]
  createdAt: number
}

export type AlicePhase =
  | 'starting'
  | 'idle'
  | 'working'
  | 'awaiting-input'
  | 'compacting'
  | 'retrying'
  | 'stopped'
  | 'failed'

/** 会话快照。streamingMessage 是正在写的那一条，整条替换，不往上拼；revision 只收更新的。 */
export type AliceSnapshot = {
  agent: string
  phase: AlicePhase
  messages: readonly AliceMessage[]
  streamingMessage: AliceMessage | null
  requests: readonly AliceRequest[]
  error: string | null
  revision: number
}

/** 面板记住的会话：OpenAlice 的工作区 id 与会话 id。 */
export type AliceSession = { wsId: string; sessionId: string }

/** 收件箱的一条报告。origin 只留我们用得上的：哪种来源、交互会话的 id、无人值守运行的 id。 */
export type AliceReport = {
  id: string
  ts: number
  workspaceId: string
  workspaceLabel: string | null
  body: string
  origin: { kind: string; sessionId: string | null; runId: string | null } | null
}

/** 收件箱的一页：新的在前；hasMore 是更旧的还有没有。 */
export type AliceInboxPage = { reports: readonly AliceReport[]; hasMore: boolean }

/** 报告里引用的一个文件：路径，和它在工作区里还在不在。 */
export type AliceReportFile = { path: string; available: boolean }

/** 闲时多久拉一次（对话面板的会话与报告格子共用，照 OpenAlice 自己页面的 1.5 秒）。 */
export const ALICE_IDLE_MS = 1500
/** 出错（连不上）后隔多久再试。 */
export const ALICE_RETRY_MS = 3000

export type AliceClient = {
  /** 连得上吗：探 /api/version（公开接口）。 */
  probe(signal?: AbortSignal): Promise<{ ok: true; version: string } | { ok: false; message: string }>
  /** 新对话，第一句话一起发出去。 */
  start(prompt: string): Promise<AliceSession>
  /** 快照；给了 revision 且没变时是 null。会话的进程没在跑会抛 AliceGone，会话没了（删掉了）抛 AliceMissing。 */
  read(session: AliceSession, revision?: number): Promise<AliceSnapshot | null>
  open(session: AliceSession): Promise<AliceSnapshot>
  prompt(session: AliceSession, message: string): Promise<AliceSnapshot>
  abort(session: AliceSession): Promise<AliceSnapshot>
  /** 回答一个请求：选项 id；允许自己写的提问传空选项与文字。 */
  respond(session: AliceSession, requestId: string, optionId: string, text?: string): Promise<AliceSnapshot>
  /** 收件箱：最新的 limit 条（新的在前），给了 before 取那一条之前的。 */
  inbox(options?: { limit?: number; before?: string }, signal?: AbortSignal): Promise<AliceInboxPage>
  /** 一条报告引用的文件。 */
  reportFiles(id: string, signal?: AbortSignal): Promise<readonly AliceReportFile[]>
}

/** 会话的进程没在跑（OpenAlice 重启过、会话被暂停）：调用方 open 一次再读。 */
export class AliceGone extends Error {}
/** OpenAlice 里没有这个会话了（删掉了）：只能开新对话。 */
export class AliceMissing extends Error {}

/** 正在一轮里：等人回答（awaiting-input）也算，这时输入框是「停止」，回答卡才是往下走的路。照 OpenAlice 的 isBusy。 */
export const aliceBusy = (phase: AlicePhase | undefined): boolean =>
  phase === 'working' || phase === 'retrying' || phase === 'compacting' || phase === 'awaiting-input'

// 新对话的第一句话后面附一段说明（分析工具的格式，#182）：Agent 读得到，对话里画用户的话时只画说明之前的。
// OpenAlice 没有给会话加系统提示的接口，这是 #182 定的退路；以后它有了工作区技能，就改成技能，这一段删掉。
const BRIEF_MARKER = '\n\n<!-- katana:brief -->\n'

export const withBrief = (text: string, brief: string): string => `${text}${BRIEF_MARKER}${brief}`

/** 用户自己写的那部分。 */
export const withoutBrief = (text: string): string => {
  const at = text.indexOf(BRIEF_MARKER)
  return at < 0 ? text : text.slice(0, at)
}

export const DEFAULT_ALICE_URL = 'http://127.0.0.1:47331'

/** 地址只认 http(s) 的 origin，路径、查询都去掉；写错了是 null。 */
export function normalizeAliceUrl(input: string): string | null {
  try {
    const url = new URL(input.trim())
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}

const nonEmpty = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null)

/** 一条报告：id、ts、workspaceId、body 缺一个就不认（不编），其余缺了是 null。 */
export function parseReport(value: unknown): AliceReport | null {
  if (typeof value !== 'object' || value === null) return null
  const item = value as Record<string, unknown>
  const id = nonEmpty(item.id)
  const workspaceId = nonEmpty(item.workspaceId)
  if (!id || !workspaceId || typeof item.ts !== 'number' || typeof item.body !== 'string') return null
  const origin =
    typeof item.origin === 'object' && item.origin !== null ? (item.origin as Record<string, unknown>) : null
  return {
    id,
    ts: item.ts,
    workspaceId,
    workspaceLabel: nonEmpty(item.workspaceLabel),
    body: item.body,
    origin: origin && {
      kind: nonEmpty(origin.kind) ?? 'manual',
      sessionId: nonEmpty(origin.sessionId),
      runId: nonEmpty(origin.runId),
    },
  }
}

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

export function createAliceClient(
  baseUrl: string,
  fetchImpl: Fetch = (input, init) => fetch(input, init),
): AliceClient {
  const sessionUrl = ({ wsId, sessionId }: AliceSession, tail = '') =>
    `${baseUrl}/api/workspaces/${encodeURIComponent(wsId)}/sessions/${encodeURIComponent(sessionId)}/web${tail}`

  const probeFailed = (message: string) => {
    log.error('connections.agent', `连不上 OpenAlice（${baseUrl}）：${message}`)
    return { ok: false as const, message }
  }
  const body = async (res: Response): Promise<Record<string, unknown> | null> => {
    const value: unknown = await res.json().catch(() => null)
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null
  }
  const failure = (res: Response, data: Record<string, unknown> | null, action: string) => {
    // 只认字符串的说明：error 是对象时不写成 [object Object]。
    const said = [data?.message, data?.error].find(
      (value): value is string => typeof value === 'string' && value !== '',
    )
    return new Error(said ?? `${action}失败：HTTP ${res.status}`)
  }

  const mutate = async (url: string, action: string, payload?: unknown): Promise<AliceSnapshot> => {
    const res = await fetchImpl(
      url,
      payload === undefined
        ? { method: 'POST' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
    )
    const data = await body(res)
    if (!res.ok || !data?.snapshot) throw failure(res, data, action)
    return data.snapshot as AliceSnapshot
  }

  return {
    async probe(signal) {
      try {
        // currentOnly：不让它顺带去查新版本（那要连外网）。
        const res = await fetchImpl(`${baseUrl}/api/version?currentOnly=1`, { signal })
        if (!res.ok) return probeFailed(`HTTP ${res.status}`)
        const data = await body(res)
        return { ok: true, version: typeof data?.current === 'string' ? data.current : '' }
      } catch (error) {
        return probeFailed(error instanceof Error ? error.message : String(error))
      }
    },
    async start(prompt) {
      const res = await fetchImpl(`${baseUrl}/api/workspaces/quick-chat`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ prompt, surface: 'webpi' }),
      })
      const data = await body(res)
      const session = data?.session as { sessionId?: unknown; wsId?: unknown } | undefined
      if (!res.ok || typeof session?.sessionId !== 'string' || typeof session.wsId !== 'string')
        // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
        throw failure(res, data, '新对话')
      return { wsId: session.wsId, sessionId: session.sessionId }
    },
    async read(session, revision) {
      const res = await fetchImpl(
        sessionUrl(session, revision === undefined ? '' : `?revision=${encodeURIComponent(String(revision))}`),
      )
      const data = await body(res)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (res.status === 404) throw new AliceMissing('OpenAlice 里没有这个会话了')
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (res.status === 409 && data?.error === 'web_not_running') throw new AliceGone('会话没在运行')
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok) throw failure(res, data, '读会话')
      if (data?.unchanged) return null
      if (!data?.snapshot) throw new Error('回来的数据里没有快照')
      return data.snapshot as AliceSnapshot
    },
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
    open: (session) => mutate(sessionUrl(session, '/open'), '打开会话'),
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
    prompt: (session, message) => mutate(sessionUrl(session, '/prompt'), '发送', { message }),
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
    abort: (session) => mutate(sessionUrl(session, '/abort'), '停止'),
    respond: (session, requestId, optionId, text) =>
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      mutate(sessionUrl(session, '/respond'), '回答', { requestId, optionId, ...(text === undefined ? {} : { text }) }),
    async inbox(options = {}, signal) {
      const query = new URLSearchParams()
      if (options.limit !== undefined) query.set('limit', String(options.limit))
      if (options.before) query.set('before', options.before)
      const res = await fetchImpl(`${baseUrl}/api/inbox/history?${query}`, { signal })
      const data = await body(res)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok || !Array.isArray(data?.entries)) throw failure(res, data, '读收件箱')
      return {
        reports: data.entries.flatMap((entry) => parseReport(entry) ?? []),
        hasMore: data.hasMore === true,
      }
    },
    async reportFiles(id, signal) {
      const res = await fetchImpl(`${baseUrl}/api/inbox/${encodeURIComponent(id)}/files`, { signal })
      const data = await body(res)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok || !Array.isArray(data?.files)) throw failure(res, data, '读报告的文件')
      return data.files.flatMap((file: unknown) => {
        const path = nonEmpty((file as { path?: unknown } | null)?.path)
        return path ? [{ path, available: (file as { available?: unknown }).available === true }] : []
      })
    },
  }
}
