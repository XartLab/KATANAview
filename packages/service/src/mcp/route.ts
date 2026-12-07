// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务的 MCP（#451，决策记录 0060）：
//   POST /mcp                  Streamable HTTP（官方 SDK，无会话，直接回 JSON）；GET、DELETE 回 405。三关见下；过了三关再过限流（每个令牌一只令牌桶，rate-limit.ts），
//                              超了回 429 加 Retry-After（秒）与 JSON-RPC 错误体 {jsonrpc, id: null, error: {code: -32029, message, data: {retryAfter}}}
//   POST   /mcp/tokens         {name, events?} → {name, token, url}：发令牌，明文只在这一次回答里；同名再发就是换新；名字不合 400 {error: 'invalid_name'}，满了 409 {error: 'too_many'}；
//                              events 是事件流的事件范围（'alert' | 'rule' | 'task' 的子集，不给沿用旧的、新令牌三类全收），有认不得的 400 {error: 'invalid_events'}
//   GET    /mcp/tokens         {tokens: [{name, createdAt, lastUsedAt, events, usage: {used, denied, perMinute, burst}}]}：usage 是近一分钟放行与被拒（429）的次数
//   DELETE /mcp/tokens/<名字>   → {ok: true}；没有这个令牌 404；它开着的事件流一并断开
//   PUT    /mcp/tools          {tools: [{name, description, inputSchema}]} → {ok: true}：页面交当前的工具说明；形状不对 400
// /mcp/tokens 与 /mcp/tools 是界面用的，只给 ui 角色，走 server.ts 里原有的三关（Host、Origin、运行 token）。
// /mcp 的三关与它们相反（决策记录 0060 第 4 节）：Host 同样要对（挡 DNS 重绑定）；Origin 必须没有（命令行 Agent 不带 Origin，浏览器里的网页发 POST 一定带，一律 403，且不带 CORS 头）；
// 令牌只认 MCP 令牌（运行 token、测试车道 token 都不认）。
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
import { parseKinds } from './journal.ts'
import type { McpService } from './service.ts'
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
export const rateLimited = (perMinute: number, seconds: number) =>
  `Too many requests for this token (limit ${perMinute} per minute): retry after ${seconds} seconds`
/**
 * 限流的 JSON-RPC 错误码：JSON-RPC 2.0 规范第 5.1 节把 -32000 到 -32099 留给实现自定的服务端错误，取 -32029（尾数照 HTTP 429 好认）。
 * 请求体还没读（超限的不读体，省掉解析），不知道请求的 id，按规范回 id: null。
 */
export const RATE_LIMITED_CODE = -32029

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

/** version：令牌这一版（存的摘要），事件流的票据绑它。 */
export type Agent = { name: string; principal: Principal; version: string }

/**
 * Agent 那头的关（/mcp 与开放面的其余接口共用）：Host 对、没有 Origin、方法对、MCP 令牌对、没超限流。
 * 不过就把拒绝写完回 null。拒绝都不带 CORS 头：浏览器里的网页读不到响应；预检（OPTIONS）同样带 Origin，一律 403。
 */
export function agentGate(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  method: string,
): Agent | null {
  const deny = (status: number, body: unknown, headers: Record<string, string> = {}): null => {
    plain(response, status, body, headers)
    return null
  }
  if (request.headers.host !== `127.0.0.1:${port}`) return deny(403, { error: 'forbidden' })
  if (request.headers.origin !== undefined) return deny(403, { error: 'forbidden' })
  if (request.method !== method) return deny(405, { error: 'method_not_allowed' }, { allow: method })
  const header = request.headers.authorization
  const presented = header?.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''
  const who = presented === '' ? null : service.resolve(presented)
  if (!who) return deny(401, { error: 'unauthorized' }, { 'www-authenticate': 'Bearer' })
  const admission = service.admit(who.principal, who.name)
  if (!admission.allowed) {
    const message = rateLimited(service.rate.perMinute, admission.retryAfterSec)
    return deny(
      429,
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: RATE_LIMITED_CODE, message, data: { retryAfter: admission.retryAfterSec } },
      },
      { 'retry-after': String(admission.retryAfterSec) },
    )
  }
  return who
}

/** POST /mcp（路径是 /mcp 的请求都归这里）。 */
export async function handleMcp(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  version: string,
): Promise<void> {
  const who = agentGate(service, request, response, port, 'POST')
  if (!who) return

  let body: unknown
  try {
    body = await readJson(request, MAX_REQUEST)
  } catch (error) {
    if (error instanceof BodyError) return plain(response, error.reply.status, error.reply.body)
    throw error
  }

  const queue = service.pageCalls.of(who.principal)
  const tools = service.of(who.principal).tools.get()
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
      if (method === 'GET')
        return reply(200, {
          tokens: scope.tokens.list().map((info) => ({ ...info, usage: service.usage(principal, info.name) })),
        })
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const body = await readJson(request, MAX_TOKEN_REQUEST)
      // 事件范围（#2778）：不给沿用旧的（新令牌是三类全收）；给了但有认不得的类 400。
      const events = isRecord(body) && body.events !== undefined ? parseKinds(body.events) : undefined
      if (events === null) return reply(400, { error: 'invalid_events' })
      const issued = scope.tokens.issue(isRecord(body) && typeof body.name === 'string' ? body.name : '', events)
      if (!issued.ok)
        return issued.reason === 'name' ? reply(400, { error: 'invalid_name' }) : reply(409, { error: 'too_many' })
      // 同名换新（可能顺带收窄了事件范围）：旧令牌开着的事件流一并断开，旧客户端不再收到事件（PR #2782 审查）。
      // 开着的流都是换新之前开的，这时按名字断就是断旧令牌的；新令牌要重新换票开流。
      scope.feed.closeFor(issued.info.name)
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
    const match = /^\/mcp\/tokens\/([^/]+)$/.exec(pathname)
    if (!match) return reply(404, { error: 'not_found' })
    if (method !== 'DELETE') return reply(405, { error: 'method_not_allowed' })
    const name = decodeURIComponent(match[1]!)
    if (!scope.tokens.revoke(name)) return reply(404, { error: 'not_found' })
    scope.buckets.delete(name)
    // 它开着的事件流一并断开（#2778）。
    scope.feed.closeFor(name)
    // 作废是怀疑令牌泄露时的应急动作：这个 Agent 已排队、已开始的调用一起放掉，不再执行、不再交回（PR #2301 审查）。
    service.pageCalls.of(principal).cancelIdentity({ kind: 'cli', name })
    return reply(200, { ok: true })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
