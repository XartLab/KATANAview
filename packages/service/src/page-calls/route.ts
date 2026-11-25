// SPDX-License-Identifier: AGPL-3.0-only
// 页面待执行队列的 HTTP 接口（#451，决策记录 0060），只给 ui 角色（别的角色一律 403：取调用、交结果是界面的事）：
//   GET  /page-calls                      {calls: [{callId, identity: {kind, name}, name, arguments, unattended}]}：取走还没被取走的调用（每个调用只交给一个窗口）
//   POST /page-calls/<callId>/begin       页面要开始执行这个调用 → {ok: true}；调用已超时、被取消或已经开始就 404，页面跳过不执行
//   POST /page-calls/<callId>/result      {text, isError} → {ok: true}；没有这个等待中的调用 404
// 过的关同别的接口：Host、Origin、Bearer token（server.ts）。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { PageCallsService } from './queue.ts'

export const PAGE_CALLS_PATH = '/page-calls'
/** 结果请求体上限：同聊天与任务的 1 MiB（页面那头的 MAX_RESULT_CHARS 在它之下，超了截断）。 */
const MAX_REQUEST = 1024 * 1024

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export async function routePageCalls(
  service: PageCallsService | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: Role,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== PAGE_CALLS_PATH && !pathname.startsWith(`${PAGE_CALLS_PATH}/`)) return false
  const reply = (status: number, body: unknown) => {
    response.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...cors,
    })
    response.end(JSON.stringify(body))
    return true
  }
  if (role !== 'ui') return reply(403, { error: 'forbidden' })
  if (!service) return reply(404, { error: 'not_found' })
  const queue = service.of(principal)
  if (pathname === PAGE_CALLS_PATH) {
    if (request.method !== 'GET') return reply(405, { error: 'method_not_allowed' })
    return reply(200, { calls: queue.take() })
  }
  const match = /^\/page-calls\/([^/]+)\/(result|begin)$/.exec(pathname)
  if (!match) return reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  if (match[2] === 'begin')
    return queue.begin(decodeURIComponent(match[1]!)) ? reply(200, { ok: true }) : reply(404, { error: 'not_found' })
  try {
    const body = await readJson(request, MAX_REQUEST)
    if (!isRecord(body) || typeof body.text !== 'string' || typeof body.isError !== 'boolean')
      return reply(400, { error: 'invalid' })
    return queue.deliver(decodeURIComponent(match[1]!), { text: body.text, isError: body.isError })
      ? reply(200, { ok: true })
      : reply(404, { error: 'not_found' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
