// SPDX-License-Identifier: AGPL-3.0-only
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
import type { IncomingMessage, ServerResponse } from 'node:http'
import { NodeStreamableHTTPServerTransport } from '@modelcontextprotocol/node'
import {
  classifyInboundRequest,
  INVALID_PARAMS,
  ProtocolError,
  Server,
  type CallToolResult,
} from '@modelcontextprotocol/server'
import type { Role } from '@katanaview/market/wire/trading'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { CITE_DATASETS, STATE_NOT_ORDERS } from '../chat/guardrails.ts'
import { CHAT_REPLY_TOOL } from '@katanaview/market/wire/mcp-chat'
import { handleMailbox, MCP_BODY_BYTES } from './mailbox.ts'
import { serveModern, type ListenStream } from './modern.ts'
import type { McpScope, McpService } from './service.ts'
import { UNLIMITED } from './rate-limit.ts'
import type { Admission } from './tokens.ts'
import { parseTools } from './tools.ts'

export const MCP_PATH = '/mcp'
const ADMIN_PREFIX = '/mcp/'
/** 请求体上限：与 mailbox 共用一处定义（MCP_BODY_BYTES，1 MiB）：工具调用参数与聊天正文、工具说明表都在它之内。 */
const MAX_REQUEST = MCP_BODY_BYTES
/** 发令牌的请求体上限：里面只有一个名字，名字最长 64 个字符（TOKEN_NAME），4096 字节绰绰有余（起步值，待定，#2300，没有实测）。 */
const MAX_TOKEN_REQUEST = 4096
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
const chatInboxUri = (name: string) => `katana-chat://inbox/${name}`
const noticeMeta = (uri: string, { sessionId, messageId }: Notice) => ({
  sessionId,
  handle: `${uri}?${new URLSearchParams({ sessionId, messageId }).toString()}`,
})
type Notice = { sessionId: string; messageId: string }

// 同一 MCP 会话可以并发调工具。原始 POST 断开时，只取消这个请求里的调用。
const requestSignal = new AsyncLocalStorage<AbortSignal>()

/**
 * 一个 (范围 + 令牌名) 最多同时开着的会话数，超了关最老的（客户端重新 initialize 即可）；全局上限防着一次误开太多连接把服务灌满。
 * 起步值，待定，#2300。
 */
export const MAX_SESSIONS_PER_IDENTITY = 32
const MAX_SESSIONS_TOTAL = 512

type Identity = { principal: Principal; name: string; createdAt: number }
type McpSession = Identity & {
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
type Connection = McpSession | (Identity & { id: symbol; stream: ListenStream; unsubscribe: () => void })
type Registry = Map<string | symbol, Connection>
const registries = new WeakMap<McpService, Registry>()

function finishSession(session: McpSession) {
  // 先让在途调用把 cancelled 交回；提前 close 会让 SDK 丢掉该请求的响应。
  if (session.closed && !session.requests.size) void session.server.close()
}

function cleanupSession(sessions: Registry, session: Connection) {
  if (!sessions.delete(session.id)) return
  session.unsubscribe?.()
  if ('stream' in session) return session.stream.close()
  session.closed = true
  session.transport.closeStandaloneSSEStream()
  for (const controller of session.requests) controller.abort()
  finishSession(session)
}

function registryOf(service: McpService): Registry {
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
function closeSessionsForIdentity(service: McpService, principal: Principal, name: string) {
  const sessions = registryOf(service)
  for (const session of sessions.values())
    if (session.principal === principal && session.name === name) cleanupSession(sessions, session)
}

function registerConnection(sessions: Registry, fresh: Connection) {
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

/** 限流拒绝时 JSON-RPC 错误的 code：-32000 是 JSON-RPC 2.0 留给实现自定的「服务器错误」段（-32000 到 -32099）的第一个；MCP 规范没有给限流定专门的码。 */
export const RATE_LIMITED_CODE = -32000
/** RateLimit 头里策略的名字。 */
const POLICY = 'mcp'

// 给 Agent 看的话，不进翻译。
export const rateLimited = (name: string, admission: Admission) =>
  `KATANA rate limit for agent "${name}": ${admission.perMinute} calls per minute. Try again in ${admission.retryAfterSec} second${admission.retryAfterSec === 1 ? '' : 's'}; the full quota is back at ${new Date(admission.fullAt).toISOString()}.`

/**
 * 限流的响应头。不限（上限 0）时一个都不带。
 * - Retry-After（RFC 9110 10.2.3）：只在 429 上，整秒，向上取整。
 * - RateLimit-Policy、RateLimit：IETF httpapi 工作组的草案 draft-ietf-httpapi-ratelimit-headers-12（2026-11-20，2026-12-24 读）的写法，
 *   结构化字段：策略 q（额度）、w（窗口秒数）；当前 a（还剩几次）、w（多少秒后回满）。
 * - RateLimit-Limit、RateLimit-Remaining、RateLimit-Reset：同一草案 -06 及以前的三个头（Reset 是到回满的秒数）。-12 已换成上面两个，
 *   但不少客户端与库只认这三个，一并发；票 #3049 也要求这三个。
 */
export function rateLimitHeaders(admission: Admission, now: number): Record<string, string> {
  if (admission.perMinute === UNLIMITED) return {}
  const resetSec = String(Math.max(0, Math.ceil((admission.fullAt - now) / 1000)))
  const remaining = String(admission.remaining)
  return {
    ...(admission.allowed ? {} : { 'retry-after': String(admission.retryAfterSec) }),
    'ratelimit-policy': `"${POLICY}";q=${admission.perMinute};w=60`,
    ratelimit: `"${POLICY}";a=${remaining};w=${resetSec}`,
    'ratelimit-limit': String(admission.perMinute),
    'ratelimit-remaining': remaining,
    'ratelimit-reset': resetSec,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function plain(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}) {
  response.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    ...headers,
  })
  response.end(JSON.stringify(body))
}

function parseInboxUri(rawUri: string, baseUri: string) {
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
function liveStream(session: McpSession) {
  const stream = session.getResponse
  return !session.closed &&
    stream?.headersSent &&
    stream.statusCode === 200 &&
    !stream.writableEnded &&
    !stream.destroyed
    ? stream
    : null
}

async function deliverUpdated(session: McpSession, uri: string, notice: Notice) {
  const stream = liveStream(session)
  if (!stream) return false
  const before = session.streamWriteFailures
  await session.server.sendResourceUpdated({ uri, _meta: noticeMeta(uri, notice) })
  return liveStream(session) === stream && session.streamWriteFailures === before
}

function buildMcpServer(service: McpService, scope: McpScope, who: Identity, version: string) {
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

// 换连接（包括换协议）重订时，旧 GET 断流留下的订阅不再挡住新消息。
function forgetDisconnected(service: McpService, who: Identity, current?: McpSession) {
  for (const old of registryOf(service).values()) {
    if ('stream' in old || old === current || old.principal !== who.principal || old.name !== who.name) continue
    if (old.unsubscribe && !old.getResponse) {
      old.unsubscribe()
      old.unsubscribe = null
    }
  }
}

function buildLegacySession(service: McpService, scope: McpScope, who: Identity, version: string, stateful: boolean) {
  const server = buildMcpServer(service, scope, who, version)
  const uri = chatInboxUri(who.name)
  const mailbox = scope.mailbox
  server.setRequestHandler('resources/subscribe', (subscribe) => {
    if (subscribe.params.uri !== uri) throw new ProtocolError(INVALID_PARAMS, UNKNOWN_RESOURCE(subscribe.params.uri))
    if (!session) throw new ProtocolError(INVALID_PARAMS, 'resources/subscribe needs a session')
    forgetDisconnected(service, who, session)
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

/** /mcp 的三关（0060 第 4 节）：Host 对、Origin 必须没有、令牌只认 MCP 令牌。任一关不过已写响应并回 null（不带 CORS 头）。 */
function mcpGate(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
): Identity | null {
  // 以下拒绝都不带 CORS 头：浏览器里的网页读不到响应；预检（OPTIONS）同样带 Origin，一律 403。
  if (request.headers.host !== `127.0.0.1:${port}`) {
    plain(response, 403, { error: 'forbidden' })
    return null
  }
  if (request.headers.origin !== undefined) {
    plain(response, 403, { error: 'forbidden' })
    return null
  }
  const header = request.headers.authorization
  const presented = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  const who = presented === '' ? null : service.resolve(presented)
  if (!who) {
    plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
    return null
  }
  const scope = service.of(who.principal)
  const version = scope.tokens.version(who.name)
  if (version === null) {
    plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
    return null
  }
  return { name: who.name, principal: who.principal, createdAt: version }
}

/** 限流（#3049）：过了三关才 admit；被限时 JSON-RPC 错误带上请求 id（读得出时），批量或读不出写 null。不允许时已写响应并回 true。 */
function overLimit(
  service: McpService,
  scope: McpScope,
  name: string,
  body: unknown,
  response: ServerResponse,
): boolean {
  const admission = scope.tokens.admit(name)
  // 刚好在三关与这里之间被作废：同 401
  if (!admission) {
    plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
    return true
  }
  const limitHeaders = rateLimitHeaders(admission, service.now())
  if (!admission.allowed) {
    const id = isRecord(body) && (typeof body.id === 'string' || typeof body.id === 'number') ? body.id : null
    plain(
      response,
      429,
      {
        jsonrpc: '2.0',
        id,
        error: {
          code: RATE_LIMITED_CODE,
          message: rateLimited(name, admission),
          data: {
            reason: 'rate_limited',
            limitPerMinute: admission.perMinute,
            retryAfterSeconds: admission.retryAfterSec,
            fullAt: admission.fullAt,
          },
        },
      },
      limitHeaders,
    )
    return true
  }
  for (const [key, value] of Object.entries(limitHeaders)) response.setHeader(key, value)
  return false
}

/** 处理 MCP 的 Streamable HTTP 请求。 */
export async function handleMcp(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  version: string,
): Promise<void> {
  const who = mcpGate(service, request, response, port)
  if (!who) return
  const method = request.method ?? 'GET'
  if (method !== 'POST' && method !== 'GET' && method !== 'DELETE') {
    return plain(response, 405, { error: 'method_not_allowed' }, { allow: 'POST, GET, DELETE' })
  }
  const scope = service.of(who.principal)
  const sessions = registryOf(service)
  let body: unknown
  if (method === 'POST') {
    try {
      body = await readJson(request, MAX_REQUEST)
    } catch (error) {
      if (error instanceof BodyError) return plain(response, error.reply.status, error.reply.body)
      throw error
    }
    if (scope.tokens.version(who.name) !== who.createdAt)
      return plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })

    // 由 SDK 判代。新版的错误也交回新版处理，不能把缺字段的请求降级为旧版调用。
    const protocol = request.headers['mcp-protocol-version']
    const route = classifyInboundRequest({
      httpMethod: method,
      body,
      protocolVersionHeader: typeof protocol === 'string' ? protocol : undefined,
    })
    if (route.kind !== 'legacy') {
      if (overLimit(service, scope, who.name, body, response)) return
      const uri = chatInboxUri(who.name)
      return serveModern(
        request,
        response,
        body,
        () => buildMcpServer(service, scope, who, version),
        uri,
        (stream) => {
          const id = Symbol()
          forgetDisconnected(service, who)
          const unsubscribe = scope.mailbox.subscribe(who.name, (notice) => stream.send(noticeMeta(uri, notice)))
          const connection = { id, ...who, stream, unsubscribe }
          response.once('close', () => cleanupSession(sessions, connection))
          registerConnection(sessions, connection)
        },
      )
    }
  }
  const headerSessionId = request.headers['mcp-session-id']
  const sessionId = typeof headerSessionId === 'string' && headerSessionId !== '' ? headerSessionId : null

  // 会话绑定：带会话头的请求必须指着自己（同范围 + 同名 + 同 createdAt）建的活会话；轮换/作废后对不上 → 404 并清掉。
  let bound: McpSession | null = null
  if (sessionId !== null) {
    const found = sessions.get(sessionId)
    if (
      !found ||
      'stream' in found ||
      found.principal !== who.principal ||
      found.name !== who.name ||
      found.createdAt !== who.createdAt
    ) {
      return plain(response, 404, { error: 'unknown_session' })
    }
    bound = found
  } else if (method !== 'POST') {
    // GET 要 SSE 流、DELETE 要终止会话，都得指着一个会话；没会话头 405（与无会话时「GET 回 405」一致）。
    return plain(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
  }

  if (bound && method !== 'POST') {
    if (overLimit(service, scope, who.name, null, response)) return
    if (method === 'GET' && !bound.getResponse) {
      const session = bound
      session.getResponse = response
      response.once('close', () => {
        if (session.getResponse === response) session.getResponse = null
      })
    }
    // 重复 GET 由 SDK 回 409，不能让这次失败的请求覆盖原来的通知流。
    await bound.transport.handleRequest(request, response)
    return
  }

  if (overLimit(service, scope, who.name, body, response)) return
  const { server, transport, session } = bound
    ? { server: bound.server, transport: bound.transport, session: bound }
    : buildLegacySession(service, scope, who, version, isRecord(body) && body.method === 'initialize')
  const controller = new AbortController()
  session?.requests.add(controller)
  response.once('close', () => {
    controller.abort()
    if (!session) void server.close()
    else {
      session.requests.delete(controller)
      finishSession(session)
    }
  })
  if (!bound) await server.connect(transport)
  await requestSignal.run(controller.signal, () => transport.handleRequest(request, response, body))
}

/** /mcp/tokens 与 /mcp/tools：界面用，只给 ui 角色。 */
export async function routeMcpAdmin(
  service: McpService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  principal: Principal,
  port: number,
  cors: Record<string, string>,
): Promise<boolean> {
  if (!pathname.startsWith(ADMIN_PREFIX)) return false
  const reply = (status: number, body: unknown) => {
    plain(response, status, body, cors)
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!service) return reply(404, { error: 'not_found' })
  const scope = service.of(principal)
  const method = request.method ?? 'GET'
  try {
    if (pathname === '/mcp/tokens') {
      if (method === 'GET') return reply(200, { tokens: scope.tokens.list() })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_TOKEN_REQUEST)
      const issued = scope.tokens.issue(isRecord(body) && typeof body.name === 'string' ? body.name : '')
      if (!issued.ok)
        return reply(issued.reason === 'name' ? 400 : 409, {
          error: issued.reason === 'name' ? 'invalid_name' : 'too_many',
        })
      closeSessionsForIdentity(service, principal, issued.info.name)
      service.pageCalls.of(principal).cancelIdentity({ kind: 'cli', name: issued.info.name })
      return reply(200, { name: issued.info.name, token: issued.token, url: `http://127.0.0.1:${port}${MCP_PATH}` })
    }
    if (pathname.startsWith('/mcp/chat')) {
      const url = new URL(request.url ?? pathname, 'http://127.0.0.1')
      const handled = await handleMailbox(
        scope.mailbox,
        scope.tokens,
        method ?? 'GET',
        pathname,
        url,
        request,
        (status: number, body: unknown) => {
          plain(response, status, body, cors)
        },
      )
      return handled ? true : reply(404, { error: 'not_found' })
    }
    if (pathname === '/mcp/tools') {
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_REQUEST)
      const tools = parseTools(isRecord(body) ? body.tools : undefined)
      if (!tools) return reply(400, { error: 'invalid' })
      scope.tools.set(tools)
      return reply(200, { ok: true })
    }
    const limit = /^\/mcp\/tokens\/([^/]+)\/limit$/.exec(pathname)
    if (limit) {
      if (method !== 'PUT') return reply(405, { error: 'method_not_allowed' })
      const name = decodeURIComponent(limit[1]!)
      const body = await readJson(request, MAX_TOKEN_REQUEST)
      const changed = scope.tokens.setLimit(name, isRecord(body) ? (body.perMinute as number) : Number.NaN)
      if (changed === null) return reply(404, { error: 'not_found' })
      if (changed === 'invalid') return reply(400, { error: 'invalid' })
      return reply(200, { token: changed })
    }
    const match = /^\/mcp\/tokens\/([^/]+)$/.exec(pathname)
    if (!match) return reply(404, { error: 'not_found' })
    const name = decodeURIComponent(match[1]!)
    if (method !== 'DELETE') return reply(405, { error: 'method_not_allowed' })
    if (!scope.tokens.revoke(name)) return reply(404, { error: 'not_found' })
    // 作废时连已开始的调用一起取消（PR #2301）。
    closeSessionsForIdentity(service, principal, name)
    service.pageCalls.of(principal).cancelIdentity({ kind: 'cli', name })
    return reply(200, { ok: true })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
