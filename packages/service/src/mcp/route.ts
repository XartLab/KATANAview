// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务的 MCP（#451，决策记录 0060）：
//   POST /mcp                  Streamable HTTP（官方 SDK，无会话，直接回 JSON）；GET、DELETE 回 405。三关见下。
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
// tools/call 不在服务里执行：放进页面待执行队列，页面用身份 cli:<令牌名> 经 0018 的 guard 执行、交回结果，服务原样回给 Agent。
// 协议用官方 SDK 的低层 Server（工具表是页面交来的 JSON Schema，不是 zod；McpServer 的 registerTool 要 zod 形状），不自写。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { CallToolRequestSchema, ListToolsRequestSchema, type CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import type { Role } from '@katanaview/market/wire/trading'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import { CITE_DATASETS, STATE_NOT_ORDERS } from '../chat/guardrails.ts'
import type { McpService } from './service.ts'
import { UNLIMITED } from './rate-limit.ts'
import type { Admission } from './tokens.ts'
import { parseTools } from './tools.ts'

export const MCP_PATH = '/mcp'
const ADMIN_PREFIX = '/mcp/'
/** 请求体上限：工具调用的参数，1 MiB（同聊天与任务；起步值，待定，#2300，没有实测）。工具说明表约 40 个、每个几百字，也在它之内。 */
const MAX_REQUEST = 1024 * 1024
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

/** POST /mcp（路径是 /mcp 的请求都归这里）。 */
export async function handleMcp(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  version: string,
): Promise<void> {
  // 以下三种拒绝都不带 CORS 头：浏览器里的网页读不到响应；预检（OPTIONS）同样带 Origin，一律 403。
  if (request.headers.host !== `127.0.0.1:${port}`) return plain(response, 403, { error: 'forbidden' })
  if (request.headers.origin !== undefined) return plain(response, 403, { error: 'forbidden' })
  if (request.method !== 'POST') return plain(response, 405, { error: 'method_not_allowed' }, { allow: 'POST' })
  const header = request.headers.authorization
  const presented = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  const who = presented === '' ? null : service.resolve(presented)
  if (!who) return plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })

  let body: unknown
  try {
    body = await readJson(request, MAX_REQUEST)
  } catch (error) {
    if (error instanceof BodyError) return plain(response, error.reply.status, error.reply.body)
    throw error
  }

  const scope = service.of(who.principal)
  const admission = scope.tokens.admit(who.name)
  // 刚好在 resolve 与这里之间被作废：同 401
  if (!admission) return plain(response, 401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
  const limitHeaders = rateLimitHeaders(admission, service.now())
  if (!admission.allowed) {
    // 单个请求就带回它的 id，好让客户端对上；批量或读不出 id 的照 JSON-RPC 2.0 写 null。
    const id = isRecord(body) && (typeof body.id === 'string' || typeof body.id === 'number') ? body.id : null
    return plain(
      response,
      429,
      {
        jsonrpc: '2.0',
        id,
        error: {
          code: RATE_LIMITED_CODE,
          message: rateLimited(who.name, admission),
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
  }
  for (const [key, value] of Object.entries(limitHeaders)) response.setHeader(key, value)

  const queue = service.pageCalls.of(who.principal)
  const tools = scope.tools.get()
  // 无会话：每个请求一对新的 Server 与传输（SDK 无会话模式的标准做法，一个传输实例不能服务多个请求）。
  const server = new Server(
    { name: 'katana-console', version },
    {
      capabilities: { tools: {} },
      instructions:
        tools === null
          ? NO_TOOLS_YET
          : `KATANA Console trading workbench. Each tool is a KATANA platform function and runs inside the open KATANA window under the permissions the person gave this agent (cli:${who.name}). Pass the function's positional arguments, in order, as args. Changes to the interface, watchlist, ledger and orders wait for the person to confirm. ${CITE_DATASETS} ${STATE_NOT_ORDERS}`,
    },
  )
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: (tools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description,
      inputSchema: { ...tool.inputSchema, type: 'object' as const },
    })),
  }))
  server.setRequestHandler(CallToolRequestSchema, async (call): Promise<CallToolResult> => {
    const fail = (text: string): CallToolResult => ({ content: [{ type: 'text', text }], isError: true })
    const { name, arguments: args } = call.params
    if (!tools?.some((tool) => tool.name === name)) return fail(tools === null ? NO_TOOLS_YET : `unknown tool: ${name}`)
    if (!queue.windowOpen(service.windowMs, service.replyMs)) return fail(NO_WINDOW)
    if (queue.size() >= MAX_WAITING_CALLS) return fail(QUEUE_FULL)
    const enqueued = queue.enqueue(
      { identity: { kind: 'cli', name: who.name }, name, arguments: isRecord(args) ? args : {}, unattended: false },
      { timeoutMs: service.replyMs, timeoutText: replyTimeout(Math.round(service.replyMs / 1000)) },
    )
    // Agent 断开了（客户端取消、连接掉了）就不再等：调用从队列里拿掉。
    response.once('close', () => enqueued.cancel())
    const result = await enqueued.result
    if (!result) return fail('cancelled')
    return { content: [{ type: 'text', text: result.text }], isError: result.isError }
  })
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  response.once('close', () => {
    void transport.close()
    void server.close()
  })
  await server.connect(transport)
  await transport.handleRequest(request, response, body)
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
  const method = request.method
  try {
    if (pathname === '/mcp/tokens') {
      if (method === 'GET') return reply(200, { tokens: scope.tokens.list() })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_TOKEN_REQUEST)
      const issued = scope.tokens.issue(isRecord(body) && typeof body.name === 'string' ? body.name : '')
      if (!issued.ok)
        return issued.reason === 'name' ? reply(400, { error: 'invalid_name' }) : reply(409, { error: 'too_many' })
      return reply(200, { name: issued.info.name, token: issued.token, url: `http://127.0.0.1:${port}${MCP_PATH}` })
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
    // 作废是怀疑令牌泄露时的应急动作：这个 Agent 已排队、已开始的调用一起放掉，不再执行、不再交回（PR #2301 审查）。
    service.pageCalls.of(principal).cancelIdentity({ kind: 'cli', name })
    return reply(200, { ok: true })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
