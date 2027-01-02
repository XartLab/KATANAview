// SPDX-License-Identifier: AGPL-3.0-only
// MCP 会话登记与协议服务（从 route.ts 拆出）：谁连着、有哪些工具与资源、怎么通知。HTTP 入口在 route.ts。
// 本机服务的 MCP（#451，决策记录 0060）：
//   POST /mcp                  2026-07-28 每次请求自带协议版本，subscriptions/listen 的响应流收通知。
//   GET /mcp、DELETE /mcp      仅旧客户端：initialize 建会话，GET 收通知，DELETE 结束会话。
//   resources                  每个令牌一只信箱。对话和信箱默认都只读最新一条，limit 可多取。
//   tools/call chat_reply      服务核对收件人后直接把回复写进对话。
//   POST   /mcp/tokens         {name} → {name, token, url}：发令牌，明文只在这一次回答里；同名再发就是换新；名字不合 400 {error: 'invalid_name'}，满了 409 {error: 'too_many'}
//   GET    /mcp/tokens         {tokens: [{name, createdAt, lastUsedAt, perMinute, limitedCount, lastLimitedAt}]}
//   PUT    /mcp/tokens/<名字>/limit {perMinute} → {token}：改这个令牌的每分钟上限（0 = 不限，1 到 10000），立即生效；不合法 400 {error: 'invalid'}，没有这个令牌 404
//                              （用 PUT 子资源而不是 PATCH：server.ts 的 CORS 允许的方法里没有 PATCH，不为这一处放宽）
//   DELETE /mcp/tokens/<名字>   → {ok: true}；没有这个令牌 404
//   PUT    /mcp/tools          {tools: [{name, description, inputSchema}]} → {ok: true}：页面交当前的工具说明；形状不对 400
// /mcp/tokens 与 /mcp/tools 是界面用的，只给 ui 角色，走 server.ts 里原有的三关（Host、Origin、运行 token）。
// /mcp 的三关与它们相反（决策记录 0060 第 4 节）：Host 同样要对（挡 DNS 重绑定）；Origin 必须没有（命令行 Agent 不带 Origin，浏览器里的网页发 POST 一定带，一律 403，且不带 CORS 头）；
// 令牌只认 MCP 令牌（运行 token、测试车道 token 都不认）。
// 限流（#3049）：/mcp 过了三关之后按令牌过令牌桶（rate-limit.ts，默认每分钟 120 次，每个令牌可改）；一次 HTTP 请求算一次，不管里面是 initialize、
// tools/list 还是 tools/call。超限回 429，带 Retry-After 与 RateLimit 头（见 rateLimitHeaders），体是 JSON-RPC 错误，写同一个原因与要等几秒。
// 平台工具 不在服务里执行：放进页面待执行队列，页面用身份 cli:<令牌名> 经 0018 的 guard 执行、交回结果，服务原样回给 Agent。
// 协议用官方 SDK 的低层 Server（工具表是页面交来的 JSON Schema，不是 zod；McpServer 的 registerTool 要 zod 形状），不自写。

import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import type { ServerResponse } from 'node:http'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import { INVALID_PARAMS, ProtocolError, Server, type CallToolResult } from '@modelcontextprotocol/server'
import type { Principal } from '../access.ts'
import { CITE_DATASETS, STATE_NOT_ORDERS } from '../chat/guardrails.ts'
import { CHAT_REPLY_TOOL } from '@katanaview/market/wire/mcp-chat'
import { type ListenStream } from './modern.ts'
import type { McpScope, McpService } from './service.ts'

/**
 * 一个范围里同时等着（含已开始、没交回）的 MCP 调用上限：到了就直接回错，不再排队（PR #2301 审查：令牌持有者开多条连接、每批 100 个，能把服务内存与待确认项灌满）。
 * 200 = SDK 一批的上限 100 的两倍，够两个 Agent 各发满一批；起步值，待定，#2300，没有实测。
 */
export const MAX_WAITING_CALLS = 200

// 给 Agent 看的话，不进翻译。
export const NO_WINDOW = 'KATANA has no open window: open KATANA and try again'
export const NO_TOOLS_YET =
  'KATANA has not reported its tools yet: open a KATANA window once, then list the tools again.'
export const QUEUE_FULL = `KATANA already has ${MAX_WAITING_CALLS} tool calls waiting: try again after they finish`
export const replyTimeout = (seconds: number) => `KATANA's window did not answer within ${seconds} seconds`

/** 给 Agent 看的话，不进翻译。 */
export const CHAT_REPLY_OK = 'reply recorded'
export const CHAT_REPLY_REJECTED = 'chat_reply rejected: no such chat conversation for this agent'
export const UNKNOWN_RESOURCE = (uri: string) => `unknown resource: ${uri}`
export const chatInboxUri = (name: string) => `katana-chat://inbox/${name}`
export const noticeMeta = (uri: string, { sessionId, messageId }: Notice) => ({
  sessionId,
  handle: `${uri}?${new URLSearchParams({ sessionId, messageId }).toString()}`,
})
export type Notice = { sessionId: string; messageId: string }

// 同一 MCP 会话可以并发调工具。原始 POST 断开时，只取消这个请求里的调用。
export const requestSignal = new AsyncLocalStorage<AbortSignal>()

/**
 * 一个 (范围 + 令牌名) 最多同时开着的会话数，超了关最老的（客户端重新 initialize 即可）；全局上限防着一次误开太多连接把服务灌满。
 * 起步值，待定，#2300。
 */
export const MAX_SESSIONS_PER_IDENTITY = 32
export const MAX_SESSIONS_TOTAL = 512

export type Identity = { principal: Principal; name: string; createdAt: number }
export type McpSession = Identity & {
  id: string
  server: Server
  transport: NodeStreamableHTTPServerTransport
  unsubscribe: (() => void) | null
  getResponse: ServerResponse | null
  streamWriteFailures: number
  requests: Set<AbortController>
  closed: boolean
}

// 新版只登记仍开着的订阅流，不生成或接受传输会话 ID。两种连接共用限额和令牌生命周期。
export type Connection = McpSession | (Identity & { id: symbol; stream: ListenStream; unsubscribe: () => void })
export type Registry = Map<string | symbol, Connection>
export const registries = new WeakMap<McpService, Registry>()

export function finishSession(session: McpSession) {
  // 先让在途调用把 cancelled 交回；提前 close 会让 SDK 丢掉该请求的响应。
  if (session.closed && !session.requests.size) void session.server.close()
}

export function cleanupSession(sessions: Registry, session: Connection) {
  if (!sessions.delete(session.id)) return
  session.unsubscribe?.()
  if ('stream' in session) return session.stream.close()
  session.closed = true
  session.transport.closeStandaloneSSEStream()
  for (const controller of session.requests) controller.abort()
  finishSession(session)
}

export function registryOf(service: McpService): Registry {
  const existing = registries.get(service)
  if (existing) return existing
  const sessions: Registry = new Map()
  registries.set(service, sessions)
  service.detachHooks.add((principal) => {
    for (const session of sessions.values()) if (session.principal === principal) cleanupSession(sessions, session)
  })
  return sessions
}

/** 关掉 (范围 + 令牌名) 的全部会话：作废/轮换令牌时调用（开着的 GET SSE 流被关，客户端后续请求 401/404）。 */
export function closeSessionsForIdentity(service: McpService, principal: Principal, name: string) {
  const sessions = registryOf(service)
  for (const session of sessions.values())
    if (session.principal === principal && session.name === name) cleanupSession(sessions, session)
}

export function registerConnection(sessions: Registry, fresh: Connection) {
  sessions.set(fresh.id, fresh)
  const closeOldest = (match: (session: Connection) => boolean, cap: number) => {
    for (;;) {
      let count = 0
      let oldest: Connection | null = null
      for (const session of sessions.values()) {
        if (!match(session)) continue
        count += 1
        oldest ??= session
      }
      if (count <= cap || !oldest) return
      cleanupSession(sessions, oldest)
    }
  }
  closeOldest((s) => s.principal === fresh.principal && s.name === fresh.name, MAX_SESSIONS_PER_IDENTITY)
  closeOldest(() => true, MAX_SESSIONS_TOTAL)
}

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseInboxUri(rawUri: string, baseUri: string) {
  const query: { sessionId?: string; messageId?: string; limit?: number } = {}
  if (rawUri === baseUri) return query
  if (!rawUri.startsWith(`${baseUri}?`) || rawUri.includes('#')) return null
  const params = new URLSearchParams(rawUri.slice(baseUri.length + 1))
  if (!params.size) return null
  for (const [key, value] of params) {
    if (key === 'sessionId' && query.sessionId === undefined && value) {
      query.sessionId = value
    } else if (key === 'messageId' && query.messageId === undefined && value) {
      query.messageId = value
    } else if (key === 'limit' && query.limit === undefined && /^[1-9]\d*$/.test(value)) {
      query.limit = Number(value)
      if (!Number.isSafeInteger(query.limit)) return null
    } else return null
  }
  // 消息 id 只在它那段对话里找。
  if (query.messageId !== undefined && query.sessionId === undefined) return null
  return query
}

// SDK 在没有 GET 流时也会 resolve；往已关闭的流写失败只调 transport.onerror。
export function liveStream(session: McpSession) {
  const stream = session.getResponse
  return !session.closed &&
    stream?.headersSent &&
    stream.statusCode === 200 &&
    !stream.writableEnded &&
    !stream.destroyed
    ? stream
    : null
}

export async function deliverUpdated(session: McpSession, uri: string, notice: Notice) {
  const stream = liveStream(session)
  if (!stream) return false
  const before = session.streamWriteFailures
  await session.server.sendResourceUpdated({ uri, _meta: noticeMeta(uri, notice) })
  return liveStream(session) === stream && session.streamWriteFailures === before
}

export function buildMcpServer(service: McpService, scope: McpScope, who: Identity, version: string) {
  const mailbox = scope.mailbox
  const queue = service.pageCalls.of(who.principal)
  const tools = scope.tools.get()
  const uri = chatInboxUri(who.name)

  const server = new Server(
    { name: 'katana-console', version },
    {
      capabilities: { tools: {}, resources: { subscribe: true, listChanged: false } },
      instructions:
        tools === null
          ? NO_TOOLS_YET
          : `KATANA Console trading workbench. Each tool is a KATANA platform function and runs inside the open KATANA window under the permissions the person gave this agent (cli:${who.name}). Pass the function's positional arguments, in order, as args. Changes to the interface, watchlist, ledger and orders wait for the person to confirm. ${CITE_DATASETS} ${STATE_NOT_ORDERS}`,
    },
  )
  server.setRequestHandler('tools/list', () => {
    // 每次现查工具表：页面在会话已建后才交表（或换表）也要看得到，不能用建会话时的快照。
    const fresh = scope.tools.get()
    return {
      // chat_reply 永远在（页面没交过工具表时也；页面表里有同名工具时去重，以服务侧这份为准）。
      tools: [
        ...(fresh ?? [])
          .filter((tool) => tool.name !== CHAT_REPLY_TOOL.name)
          .map((tool) => ({
            name: tool.name,
            description: tool.description,
            inputSchema: { ...tool.inputSchema, type: 'object' as const },
          })),
        {
          name: CHAT_REPLY_TOOL.name,
          description: CHAT_REPLY_TOOL.description,
          inputSchema: CHAT_REPLY_TOOL.inputSchema,
          annotations: CHAT_REPLY_TOOL.annotations,
        },
      ],
    }
  })
  server.setRequestHandler('tools/call', async (call, { mcpReq }): Promise<CallToolResult> => {
    const fail = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true })
    const { name, arguments: toolArgs } = call.params
    // 唯一的服务侧回复路径：只把文本追加进对话流，不进页面队列、不执行页面工具。
    if (name === CHAT_REPLY_TOOL.name) {
      const input = isRecord(toolArgs) ? toolArgs : {}
      const sessionId = typeof input.sessionId === 'string' ? input.sessionId : ''
      const message = typeof input.message === 'string' ? input.message : ''
      return mailbox.reply(who.name, { sessionId, message })
        ? { content: [{ type: 'text', text: CHAT_REPLY_OK }], isError: false }
        : fail(CHAT_REPLY_REJECTED)
    }
    const fresh = scope.tools.get()
    if (!fresh?.some((tool) => tool.name === name)) return fail(fresh === null ? NO_TOOLS_YET : `unknown tool: ${name}`)
    if (!queue.windowOpen(service.windowMs, service.replyMs)) return fail(NO_WINDOW)
    if (queue.size() >= MAX_WAITING_CALLS) return fail(QUEUE_FULL)
    const enqueued = queue.enqueue(
      {
        identity: { kind: 'cli', name: who.name },
        name,
        arguments: isRecord(toolArgs) ? toolArgs : {},
        unattended: false,
      },
      { timeoutMs: service.replyMs, timeoutText: replyTimeout(Math.round(service.replyMs / 1000)) },
    )
    const socket = requestSignal.getStore()
    const signal = socket ? AbortSignal.any([mcpReq.signal, socket]) : mcpReq.signal
    const onAbort = () => enqueued.cancel()
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    const result = await enqueued.result
    signal.removeEventListener('abort', onAbort)
    if (!result) return fail('cancelled')
    return { content: [{ type: 'text', text: result.text }], isError: result.isError }
  })
  server.setRequestHandler('resources/templates/list', () => ({ resourceTemplates: [] }))
  server.setRequestHandler('resources/list', () => ({
    resources: [
      {
        uri,
        name: `katana chat inbox for ${who.name}`,
        mimeType: 'application/json',
        description:
          'Read the latest message. A notification handle reads exactly the message it announces (add &limit=5 for it and the 4 before it). For the latest 5 in chronological order, append ?limit=5 to the inbox URI.',
      },
    ],
  }))
  server.setRequestHandler('resources/read', async (read) => {
    const query = parseInboxUri(read.params.uri, uri)
    if (!query) throw new ProtocolError(INVALID_PARAMS, UNKNOWN_RESOURCE(read.params.uri))
    if (query.messageId !== undefined) await mailbox.settled(query.messageId)
    const snapshot = mailbox.read(who.name, query.sessionId, query.limit, query.messageId)
    return {
      contents: [{ uri: read.params.uri, mimeType: 'application/json', text: JSON.stringify(snapshot) }],
    }
  })
  return server
}

export function buildLegacySession(
  service: McpService,
  scope: McpScope,
  who: Identity,
  version: string,
  stateful: boolean,
) {
  const server = buildMcpServer(service, scope, who, version)
  const uri = chatInboxUri(who.name)
  const mailbox = scope.mailbox
  server.setRequestHandler('resources/subscribe', (subscribe) => {
    if (subscribe.params.uri !== uri) throw new ProtocolError(INVALID_PARAMS, UNKNOWN_RESOURCE(subscribe.params.uri))
    if (!session) throw new ProtocolError(INVALID_PARAMS, 'resources/subscribe needs a session')
    // 通知流断着时只是这一条不算它收到；订阅留着，重连通知流后接着收。
    session.unsubscribe ??= mailbox.subscribe(who.name, (notice) => deliverUpdated(session, uri, notice))
    return {}
  })
  server.setRequestHandler('resources/unsubscribe', (unsubscribe) => {
    if (unsubscribe.params.uri !== uri)
      throw new ProtocolError(INVALID_PARAMS, UNKNOWN_RESOURCE(unsubscribe.params.uri))
    if (session) {
      session.unsubscribe?.()
      session.unsubscribe = null
    }
    return {}
  })
  const transport = new NodeStreamableHTTPServerTransport({
    sessionIdGenerator: stateful ? () => randomUUID() : undefined,
    enableJsonResponse: true,
    ...(stateful
      ? {
          onsessioninitialized: (sessionId: string) => {
            session!.id = sessionId
            registerConnection(registryOf(service), session!)
          },
          onsessionclosed: (sessionId: string) => {
            const sessions = registryOf(service)
            const found = sessions.get(sessionId)
            if (found) cleanupSession(sessions, found)
          },
        }
      : {}),
  })
  const session: McpSession | null = stateful
    ? {
        id: '',
        ...who,
        server,
        transport,
        unsubscribe: null,
        getResponse: null,
        streamWriteFailures: 0,
        requests: new Set(),
        closed: false,
      }
    : null
  if (session) {
    transport.onerror = () => {
      session.streamWriteFailures += 1
    }
  }
  return { server, transport, session }
}
