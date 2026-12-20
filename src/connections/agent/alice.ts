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

import { log } from '../../logging/log'
import { ChatGone, ChatMissing, type ChatBackend, type ChatSession, type ChatSnapshot } from './chat-backend'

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

/** OpenAlice 的客户端：对话部分是 ChatBackend，另加只有 OpenAlice 有的收件箱（报告格子用）。 */
export type AliceClient = ChatBackend & {
  /** 收件箱：最新的 limit 条（新的在前），给了 before 取那一条之前的。 */
  inbox(options?: { limit?: number; before?: string }, signal?: AbortSignal): Promise<AliceInboxPage>
  /** 一条报告引用的文件。 */
  reportFiles(id: string, signal?: AbortSignal): Promise<readonly AliceReportFile[]>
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
  const sessionUrl = ({ wsId, sessionId }: ChatSession, tail = '') =>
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

  const mutate = async (url: string, action: string, payload?: unknown): Promise<ChatSnapshot> => {
    const res = await fetchImpl(
      url,
      payload === undefined
        ? { method: 'POST' }
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) },
    )
    const data = await body(res)
    if (!res.ok || !data?.snapshot) throw failure(res, data, action)
    return data.snapshot as ChatSnapshot
  }

  return {
    kind: 'openalice',
    id: baseUrl,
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
      if (res.status === 404) throw new ChatMissing('OpenAlice 里没有这个会话了')
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (res.status === 409 && data?.error === 'web_not_running') throw new ChatGone('会话没在运行')
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- Error 与动作名（只进错误文字），不翻，docs/contributing/i18n.md
      if (!res.ok) throw failure(res, data, '读会话')
      if (data?.unchanged) return null
      if (!data?.snapshot) throw new Error('回来的数据里没有快照')
      return data.snapshot as ChatSnapshot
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
