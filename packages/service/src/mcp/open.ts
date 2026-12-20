// SPDX-License-Identifier: AGPL-3.0-only
// MCP 开放面的分派（#2778）：路径与方法照 openapi.ts 的 MCP_ROUTES 里 surface 为 open 的几条，文档也由这张表生成，分派与契约同源。
// 都在 server.ts 的运行 token 三关之前处理：开放面自己过 Host、无 Origin、MCP 令牌（或事件流票据）几关（route.ts 的 agentGate）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import { handleEventsStream, handleEventsTicket } from './events.ts'
import { MCP_ROUTES, OPEN_PATHS, OPENAPI_PATH, openApiDocument, openSurface } from './openapi.ts'
import { agentGate, handleMcp } from './route.ts'
import type { McpService } from './service.ts'
import { EVENTS_PATH, EVENTS_TICKET_PATH } from './timing.ts'

export { OPEN_PATHS }

type Handler = (
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  version: string,
) => unknown

/** GET /openapi.json：只含开放面；工具参数取这个令牌所在范围里页面交来的工具表。 */
function handleOpenApi(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  port: number,
  version: string,
) {
  const who = agentGate(service, request, response, port, 'GET')
  if (!who) return
  const document = openApiDocument({ tools: service.of(who.principal).tools.get(), version, port })
  response.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  response.end(JSON.stringify(document, null, 2))
}

const HANDLERS: Record<string, Handler> = {
  '/mcp': handleMcp,
  [EVENTS_TICKET_PATH]: handleEventsTicket,
  [EVENTS_PATH]: handleEventsStream,
  [OPENAPI_PATH]: handleOpenApi,
}

// 表里每条开放面都得有处理的（漏了在加载时就炸，不等请求来了才 404）。
for (const route of openSurface(MCP_ROUTES))
  if (!HANDLERS[route.path]) throw new Error(`MCP open route without a handler: ${route.path}`)

/** 开放面上的一条路径：交给它的处理函数（方法由各处理函数按表里的方法查，不对回 405）。 */
export async function routeOpenSurface(
  service: McpService,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  port: number,
  version: string,
): Promise<void> {
  await HANDLERS[pathname]!(service, request, response, port, version)
}
