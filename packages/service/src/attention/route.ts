// SPDX-License-Identifier: AGPL-3.0-only
// 注意力路由的 HTTP 接口（决策记录 0057、#2209），只给 ui 角色（agent 角色 403），只有主范围有（测试车道没有），过的关同别的接口：Host、Origin、Bearer token（access.ts）：
//   POST /attention/context   {activity: 'ordering' | 'active' | 'idle' | 'background'} → {ok: true}
// 前端上报用户此刻在干什么；服务只记最后一次，超过 5 分钟没有新的上报就按 away 算（away 由服务推断，前端报它是 400）。
// 错误回答是 {error} 加状态码：400 invalid、404 not_found、405 method_not_allowed。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { MonitorAdmin } from '../monitor/route.ts'
import { isReportable } from './context.ts'

export const ATTENTION_PATH = '/attention'
const MAX_BODY = 1024

/** 不是这一族的路径返回 false（交给别的路由）；是就自己把响应写完。 */
export async function routeAttention(
  admin: MonitorAdmin | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== ATTENTION_PATH && !pathname.startsWith(`${ATTENTION_PATH}/`)) return false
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
  const service = admin?.of(principal)
  if (!service) return reply(404, { error: 'not_found' })
  if (pathname !== `${ATTENTION_PATH}/context`) return reply(404, { error: 'not_found' })
  if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' })
  try {
    const body = await readJson(request, MAX_BODY)
    const activity = typeof body === 'object' && body !== null ? (body as { activity?: unknown }).activity : undefined
    if (!isReportable(activity)) return reply(400, { error: 'invalid' })
    service.attention.report(activity)
    return reply(200, { ok: true })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
