// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import { z } from 'zod'
import type { ServiceEndpoint } from '../service/local-service'
import { sharedEndpoint } from './builtin-chat'
import { ChatMissing, type ChatBackend, type ChatSnapshot } from './chat-backend'

/** 面板只保存收件人的版本，不保存访问 MCP 的令牌。 */
export type McpRecipient = { name: string; createdAt: number }
export const mcpBackendId = ({ name, createdAt }: McpRecipient) => `mcp:${name}@${createdAt}`

const session = z.object({ wsId: z.string(), sessionId: z.string().min(1) })
const summary = z.object({
  session,
  title: z.string(),
  titled: z.boolean(),
  createdAt: z.number(),
  updatedAt: z.number(),
  messages: z.number(),
  phase: z.literal('idle'),
  agent: z.string(),
  match: z.string().nullable(),
})
const snapshot = z.object({
  revision: z.number(),
  agent: z.string(),
  phase: z.literal('idle'),
  error: z.null(),
  streamingMessage: z.null(),
  requests: z.array(z.never()),
  messages: z.array(
    z.discriminatedUnion('role', [
      z.object({ role: z.literal('user'), content: z.string(), timestamp: z.number() }),
      z.object({
        role: z.literal('assistant'),
        content: z.array(z.object({ type: z.literal('text'), text: z.string() })),
        timestamp: z.number(),
      }),
    ]),
  ),
})
const pathOf = (id: string) => `/mcp/chat/${encodeURIComponent(id)}`

/** UI 始终使用工作台自己的连接。只有 MCP 客户端使用收件令牌。 */
export function createMcpChat(
  recipient: McpRecipient,
  endpoint: () => ServiceEndpoint | null | Promise<ServiceEndpoint | null> = sharedEndpoint,
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response> = fetch,
): ChatBackend {
  const { name, createdAt } = recipient
  const request = async (path: string, init: RequestInit = {}): Promise<unknown> => {
    const at = await endpoint()
    if (!at) throw new Error(t`没有连上本机服务：MCP 对话经本机服务中转`)
    const res = await fetchImpl(`${at.url}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${at.token}`,
        ...(init.body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
    })
    if (res.status === 404) throw new ChatMissing(t`没有找到「${name}」的会话或收件令牌，请检查是否已作废或换发。`)
    if (res.status === 413) throw new Error(t`这条消息太大了：单次请求最多 1 MiB。请分开发送。`)
    if (res.status === 400) throw new Error(t`这句话没有发出去：内容不对。`)
    if (res.status === 503) {
      const body: unknown = await res.json().catch(() => null)
      const reason = body && typeof body === 'object' && 'error' in body ? body.error : null
      if (reason === 'not_subscribed') throw new Error(t`发送失败：「${name}」尚未订阅信箱。请在客户端订阅后重新发送。`)
      if (reason === 'stream_disconnected')
        throw new Error(t`发送失败：「${name}」的通知流已断开。请在客户端重连后重新发送。`)
      if (reason === 'notification_failed')
        throw new Error(t`发送失败：未能向「${name}」发出通知。请检查客户端连接后重新发送。`)
    }
    if (!res.ok) throw new Error(t`没有成功：HTTP ${res.status}`)
    return res.json()
  }
  const post = (path: string, data: unknown) => request(path, { method: 'POST', body: JSON.stringify(data) })
  const readSnapshot = (data: unknown): ChatSnapshot => {
    const parsed = z.object({ snapshot }).safeParse(data)
    if (!parsed.success) throw new Error(t`读会话回来的数据里没有快照`)
    return parsed.data.snapshot
  }
  return {
    kind: 'mcp',
    id: mcpBackendId(recipient),
    async probe(signal) {
      try {
        const raw = await request('/mcp/tokens', { signal })
        const { tokens } = z
          .object({ tokens: z.array(z.object({ name: z.string(), createdAt: z.number() })) })
          .parse(raw)
        return tokens.some((row) => row.name === name && row.createdAt === createdAt)
          ? { ok: true, version: name }
          : { ok: false, message: t`「${name}」已作废或重新发放，请重新选择收件人。` }
      } catch (cause) {
        return { ok: false, message: cause instanceof Error ? cause.message : String(cause) }
      }
    },
    async start(message) {
      const data = await post('/mcp/chat', { name, createdAt, message })
      const parsed = z.object({ session }).safeParse(data)
      if (!parsed.success || parsed.data.session.wsId !== name) throw new Error(t`没有开成对话：服务没有返回会话`)
      return parsed.data.session
    },
    async read({ sessionId }, revision) {
      const data = await request(pathOf(sessionId) + (revision === undefined ? '' : `?revision=${revision}`))
      if (data && typeof data === 'object' && 'unchanged' in data && data.unchanged === true) return null
      return readSnapshot(data)
    },
    open: async ({ sessionId }) => readSnapshot(await request(pathOf(sessionId))),
    prompt: async ({ sessionId }, message) => readSnapshot(await post(`${pathOf(sessionId)}/prompt`, { message })),
    // 信箱没有远端生成任务，也没有要人审批的请求。不会把回信当作工具命令执行。
    abort: () => Promise.reject(new Error(t`MCP 对话没有可以停止的生成任务`)),
    respond: () => Promise.reject(new Error(t`MCP 对话没有要人回答的请求：对方的回复会直接出现在对话里`)),
    directory: {
      async list(query, signal) {
        const params = new URLSearchParams({ name, createdAt: String(createdAt), query: query.trim() })
        const data = await request(`/mcp/chat?${params}`, { signal })
        const parsed = z.object({ sessions: z.array(z.unknown()) }).safeParse(data)
        if (!parsed.success) throw new Error(t`读会话目录回来的数据不对`)
        return parsed.data.sessions.flatMap((row) => {
          const parsed = summary.safeParse(row)
          return parsed.success && parsed.data.session.wsId === name ? [parsed.data] : []
        })
      },
      async rename({ sessionId }, title) {
        await post(`${pathOf(sessionId)}/rename`, { title })
      },
      async remove({ sessionId }) {
        try {
          await request(pathOf(sessionId), { method: 'DELETE' })
        } catch (cause) {
          if (!(cause instanceof ChatMissing)) throw cause
        }
      },
    },
  }
}
