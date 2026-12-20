// SPDX-License-Identifier: AGPL-3.0-only
// MCP 开放面的机器可读契约（#2778，TSP 对齐表 O05）：GET /openapi.json 回 OpenAPI 3.1，只含开放面（Agent 用的接口），不含给界面用的管理接口。
// 口径照 QuantDinger（Apache-2.0，提交 08da2f4，2026-12-07 读）backend_api_python/app/openapi/register.py 的 enrich_spec：
// 每个接口标一个可见面（它是 x-visibility: public / private / internal），按可见面过滤出对外的文档，契约有快照测试守着。只照思路重写，没有拷代码。
// 跟它不一样的：它从 Flask 的蓝图反推、再补 summary 与 tag；这里接口与契约是同一张表（OPEN_SURFACE，server.ts 按它分派、文档由它生成），
// 工具调用的参数直接用页面交来的工具表里的 JSON Schema（tools.ts，同 MCP 的 tools/list），所以文档跟实现不会各说各的。
// OpenAPI 3.1 的 Schema 对象就是 JSON Schema 2020-12 的方言，工具的 inputSchema 原样放进 components.schemas。

import type { ToolSpec } from './tools.ts'
import { EVENT_KINDS } from './journal.ts'
import { EVENTS_PATH, EVENTS_TICKET_PATH } from './timing.ts'

export const OPENAPI_PATH = '/openapi.json'

type Schema = Record<string, unknown>
type Reply = { description: string; schema?: Schema; contentType?: string; headers?: Record<string, Schema> }

/** 一个接口：方法、路径、可见面、说明、请求体与各状态码的回答。 */
export type RouteSpec = {
  method: 'get' | 'post' | 'put' | 'delete'
  path: string
  /** open：Agent 用的开放面，进 /openapi.json；ui：界面用的管理接口（运行 token + Origin），不进。 */
  surface: 'open' | 'ui'
  operationId: string
  summary: string
  /** 凭什么进：MCP 令牌（Bearer）、事件流票据（查询串）、运行 token（界面）。 */
  auth: 'mcpToken' | 'ticket' | 'runToken'
  parameters?: Schema[]
  body?: Schema
  replies: Record<string, Reply>
}

const ref = (name: string): Schema => ({ $ref: `#/components/schemas/${name}` })
const json = (description: string, schema: Schema, headers?: Record<string, Schema>): Reply => ({
  description,
  schema,
  ...(headers ? { headers } : {}),
})
const ERROR = (description: string) => json(description, ref('Error'))
const RETRY_AFTER = {
  'Retry-After': {
    description: 'Seconds until the token bucket has room for one more call (rounded up).',
    schema: { type: 'integer', minimum: 1 },
  },
}
/** 过 /mcp 三关与限流的接口共有的拒绝（route.ts 的 agentGate）。 */
const GATED: Record<string, Reply> = {
  '401': json('Missing or unknown MCP token.', ref('Error'), {
    'WWW-Authenticate': { description: 'Bearer', schema: { type: 'string' } },
  }),
  '403': ERROR('Wrong Host header, or the request carries an Origin header (browsers are refused).'),
  '405': ERROR('Wrong method.'),
  '429': json('Rate limited: this token used up its bucket.', ref('RateLimited'), RETRY_AFTER),
}

/**
 * MCP 这一族的全部接口。server.ts 按 open 的几条分派（不在表里的开放面路径进不来），文档只出 open 的。
 * 回答的形状改了而这张表没改，events.test.ts / mcp.test.ts 照着真服务的回答会红；表改了而快照没更新，openapi.test.ts 红。
 */
export const MCP_ROUTES: readonly RouteSpec[] = [
  {
    method: 'post',
    path: '/mcp',
    surface: 'open',
    operationId: 'mcp',
    summary: 'MCP Streamable HTTP endpoint (stateless, JSON responses). Tool calls run in the open KATANA window.',
    auth: 'mcpToken',
    body: { anyOf: [ref('ToolsCallRequest'), ref('JsonRpcRequest')] },
    replies: {
      '200': json('JSON-RPC response.', ref('JsonRpcResponse')),
      '400': ERROR('The body is not valid JSON.'),
      '413': ERROR('The body is larger than 1 MiB.'),
      '415': ERROR('The body is not application/json.'),
      ...GATED,
    },
  },
  {
    method: 'post',
    path: EVENTS_TICKET_PATH,
    surface: 'open',
    operationId: 'issueEventTicket',
    summary: 'Trade the MCP token for a one-time event stream ticket that expires in 60 seconds.',
    auth: 'mcpToken',
    replies: { '200': json('A ticket for GET /mcp/events.', ref('EventTicket')), ...GATED },
  },
  {
    method: 'get',
    path: EVENTS_PATH,
    surface: 'open',
    operationId: 'streamEvents',
    summary:
      'Server-Sent Events: alert triggers, monitor rule triggers and finished unattended tasks the token may see. Each event carries an id; reconnect with a new ticket and Last-Event-ID to resume. A comment line is sent every 15 seconds.',
    auth: 'ticket',
    parameters: [
      { name: 'ticket', in: 'query', required: true, schema: { type: 'string' }, description: 'One-time ticket.' },
      {
        name: 'Last-Event-ID',
        in: 'header',
        required: false,
        schema: { type: 'string' },
        description: 'Resume after this event id.',
      },
      {
        name: 'lastEventId',
        in: 'query',
        required: false,
        schema: { type: 'string' },
        description: 'Same as Last-Event-ID, for clients that cannot set headers.',
      },
    ],
    replies: {
      '200': {
        description:
          'Event stream. `event:` is alert, rule or task with `data:` an Event; `event: gap` with `data:` a Gap comes first when events were lost.',
        contentType: 'text/event-stream',
        schema: { oneOf: [ref('Event'), ref('Gap')] },
      },
      '401': ERROR('Missing, used, expired or unknown ticket, or the token was revoked.'),
      '403': ERROR('Wrong Host header, or the request carries an Origin header.'),
      '405': ERROR('Wrong method.'),
      '503': ERROR('Too many open streams.'),
    },
  },
  {
    method: 'get',
    path: OPENAPI_PATH,
    surface: 'open',
    operationId: 'openApi',
    summary: 'This document: the open surface only, with the tool arguments the window reported.',
    auth: 'mcpToken',
    replies: { '200': json('OpenAPI 3.1 document.', { type: 'object' }), ...GATED },
  },
  // ---- 界面用的管理接口：不进文档（运行 token + Origin，只给 ui 角色） ----
  {
    method: 'get',
    path: '/mcp/tokens',
    surface: 'ui',
    operationId: 'listTokens',
    summary: 'List MCP tokens',
    auth: 'runToken',
    replies: {},
  },
  {
    method: 'post',
    path: '/mcp/tokens',
    surface: 'ui',
    operationId: 'issueToken',
    summary: 'Issue an MCP token',
    auth: 'runToken',
    replies: {},
  },
  {
    method: 'delete',
    path: '/mcp/tokens/{name}',
    surface: 'ui',
    operationId: 'revokeToken',
    summary: 'Revoke an MCP token',
    auth: 'runToken',
    replies: {},
  },
  {
    method: 'put',
    path: '/mcp/tools',
    surface: 'ui',
    operationId: 'reportTools',
    summary: 'The window reports its tools',
    auth: 'runToken',
    replies: {},
  },
]

/** 开放面：按可见面过滤（照 QuantDinger 的 x-visibility 过滤思路）。 */
export const openSurface = (routes: readonly RouteSpec[]): RouteSpec[] =>
  routes.filter((route) => route.surface === 'open')

/** 这条路径在开放面上吗（server.ts 分派用）。 */
export const OPEN_PATHS: ReadonlySet<string> = new Set(openSurface(MCP_ROUTES).map((route) => route.path))

/** components.schemas 的名字只许 [A-Za-z0-9._-]（OpenAPI 3.1 第 4.8.7.1 节）；工具名本来就在这个字符集里（tools.ts 的 TOOL_NAME）。 */
const toolSchemaName = (name: string) => `tool.${name}`

function components(tools: readonly ToolSpec[] | null): Schema {
  const toolSchemas = Object.fromEntries(
    (tools ?? []).map((tool) => [
      toolSchemaName(tool.name),
      { ...tool.inputSchema, type: 'object', description: tool.description },
    ]),
  )
  const params =
    tools && tools.length > 0
      ? {
          oneOf: tools.map((tool) => ({
            type: 'object',
            required: ['name'],
            properties: { name: { const: tool.name }, arguments: ref(toolSchemaName(tool.name)) },
          })),
        }
      : { type: 'object', required: ['name'], properties: { name: { type: 'string' }, arguments: { type: 'object' } } }
  return {
    securitySchemes: {
      mcpToken: {
        type: 'http',
        scheme: 'bearer',
        description: 'MCP token issued under Connections > Agent > MCP tokens in KATANA.',
      },
      ticket: {
        type: 'apiKey',
        in: 'query',
        name: 'ticket',
        description: 'One-time ticket from POST /mcp/events/ticket.',
      },
    },
    schemas: {
      JsonRpcRequest: {
        type: 'object',
        required: ['jsonrpc', 'method'],
        properties: {
          jsonrpc: { const: '2.0' },
          id: { type: ['string', 'integer'] },
          method: { type: 'string' },
          params: { type: 'object' },
        },
      },
      ToolsCallRequest: {
        type: 'object',
        required: ['jsonrpc', 'id', 'method', 'params'],
        properties: {
          jsonrpc: { const: '2.0' },
          id: { type: ['string', 'integer'] },
          method: { const: 'tools/call' },
          params,
        },
      },
      JsonRpcResponse: {
        type: 'object',
        required: ['jsonrpc'],
        properties: {
          jsonrpc: { const: '2.0' },
          id: { type: ['string', 'integer', 'null'] },
          result: { type: 'object' },
          error: ref('JsonRpcError'),
        },
      },
      JsonRpcError: {
        type: 'object',
        required: ['code', 'message'],
        properties: { code: { type: 'integer' }, message: { type: 'string' }, data: {} },
      },
      RateLimited: {
        type: 'object',
        required: ['jsonrpc', 'id', 'error'],
        properties: {
          jsonrpc: { const: '2.0' },
          id: { type: 'null' },
          error: {
            type: 'object',
            required: ['code', 'message', 'data'],
            properties: {
              code: { const: -32029 },
              message: { type: 'string' },
              data: {
                type: 'object',
                required: ['retryAfter'],
                properties: { retryAfter: { type: 'integer', minimum: 1 } },
              },
            },
          },
        },
      },
      Error: {
        type: 'object',
        required: ['error'],
        properties: { error: { type: 'string' }, message: { type: 'object' } },
      },
      EventTicket: {
        type: 'object',
        required: ['ticket', 'expiresIn', 'stream'],
        properties: {
          ticket: { type: 'string' },
          expiresIn: { type: 'integer', description: 'Seconds.' },
          stream: { type: 'string', description: 'Path to open, ticket included.' },
        },
      },
      Event: {
        type: 'object',
        required: ['id', 'kind', 'ref', 'summary', 'at'],
        properties: {
          id: { type: 'string', description: 'Resume id: <boot>-<sequence>. Same as the SSE id: line.' },
          kind: { enum: [...EVENT_KINDS] },
          ref: { type: 'string', description: 'Id in the source: alert trigger, monitor event or task run.' },
          summary: { type: 'string', maxLength: 200 },
          at: { type: 'integer', description: 'Milliseconds since the Unix epoch.' },
        },
      },
      Gap: {
        type: 'object',
        required: ['reason'],
        properties: { reason: { enum: ['restarted', 'evicted'] } },
      },
      ...toolSchemas,
    },
  }
}

function operation(route: RouteSpec): Schema {
  const responses = Object.fromEntries(
    Object.entries(route.replies).map(([status, reply]) => [
      status,
      {
        description: reply.description,
        ...(reply.headers ? { headers: reply.headers } : {}),
        ...(reply.schema ? { content: { [reply.contentType ?? 'application/json']: { schema: reply.schema } } } : {}),
      },
    ]),
  )
  return {
    operationId: route.operationId,
    summary: route.summary,
    security: route.auth === 'runToken' ? [] : [{ [route.auth]: [] }],
    ...(route.parameters ? { parameters: route.parameters } : {}),
    ...(route.body ? { requestBody: { required: true, content: { 'application/json': { schema: route.body } } } } : {}),
    responses,
  }
}

/** 生成文档：只出开放面；tools 是页面交来的工具表（从没交过是 null，tools/call 的参数退成任意对象）。 */
export function openApiDocument(options: {
  routes?: readonly RouteSpec[]
  tools: readonly ToolSpec[] | null
  version: string
  port: number
}): Schema {
  const paths: Record<string, Record<string, Schema>> = {}
  for (const route of openSurface(options.routes ?? MCP_ROUTES)) {
    paths[route.path] = { ...paths[route.path], [route.method]: operation(route) }
  }
  return {
    openapi: '3.1.0',
    info: {
      title: 'KATANA local service: MCP open surface',
      version: options.version,
      description:
        'Listens on 127.0.0.1 only. Rate limit: one token bucket per MCP token. Management endpoints for the KATANA window are not part of this surface.',
      license: { name: 'AGPL-3.0-only', identifier: 'AGPL-3.0-only' },
    },
    servers: [{ url: `http://127.0.0.1:${options.port}` }],
    paths,
    components: components(options.tools),
  }
}
