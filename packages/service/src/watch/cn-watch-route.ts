// SPDX-License-Identifier: AGPL-3.0-only
// A 股异动规则的 HTTP 接口（#3038），只给 ui 角色（agent 角色 403：规则是人定的，Agent 要改走页面的确认）：
//   GET    /watch/cn/rules          → CnWatchView：{at, rules, status: {<规则 id>: {check, last, today}}, channels}
//   POST   /watch/cn/rules          规则草稿（cn-watch-rules.ts 的 CnWatchRuleDraft）→ {rule}；不合格 400 {error: 'invalid', field, reason}
//   PUT    /watch/cn/rules/<id>     同上，改一条 → {rule}；没有这条 404
//   DELETE /watch/cn/rules/<id>     → {ok: true}；内置的 409 {error: 'builtin'}（内置的只能停）；写盘失败 500 {error: 'write_failed'}
// 每个主体一份（主范围存数据目录，测试车道各一份内存的）：CnWatchHub.of(主体)，没有异动源的主体读回 null，改与删 404。

import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Principal } from '../access.ts'
import { BodyError, readJson } from '../credential-admin.ts'
import type { CnWatchService } from './cn-watch.ts'

export const CN_WATCH_PATH = '/watch/cn/rules'

/** 规则草稿的请求体上限：一条规则最多 500 只票（每只十来个字符）加板块与渠道，16 KiB 够。 */
const MAX_REQUEST = 16 * 1024

export type CnWatchHub = {
  of(principal: Principal): CnWatchService | null
}

/** 一张按主体登记的表：主范围在 production.ts 登记，测试车道建车道时登记、删车道时撤。 */
export function createCnWatchHub(): CnWatchHub & {
  set(principal: Principal, service: CnWatchService): void
  delete(principal: Principal): void
} {
  const services = new Map<Principal, CnWatchService>()
  return {
    of: (principal) => services.get(principal) ?? null,
    set: (principal, service) => void services.set(principal, service),
    delete: (principal) => void services.delete(principal),
  }
}

export async function routeCnWatch(
  hub: CnWatchHub | undefined,
  request: IncomingMessage,
  response: ServerResponse,
  pathname: string,
  role: string,
  principal: Principal,
  cors: Record<string, string>,
): Promise<boolean> {
  if (pathname !== CN_WATCH_PATH && !pathname.startsWith(`${CN_WATCH_PATH}/`)) return false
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
  const service = hub?.of(principal)
  // 页面开机就读一次：没有异动源（开发入口的主范围）时读回 null，不让控制台记一条 404。改与删照旧 404。
  if (!service)
    return pathname === CN_WATCH_PATH && request.method === 'GET'
      ? reply(200, null)
      : reply(404, { error: 'not_found' })
  const method = request.method
  const failed = (problem: { field?: string; reason: string }) =>
    problem.reason === 'not_found'
      ? reply(404, { error: 'not_found' })
      : problem.reason === 'write_failed'
        ? reply(500, { error: 'write_failed' })
        : reply(400, { error: 'invalid', ...problem })
  try {
    if (pathname === CN_WATCH_PATH) {
      if (method === 'GET') return reply(200, service.view())
      if (method !== 'POST') return reply(405, { error: 'method_not_allowed' })
      const result = service.store.add(await readJson(request, MAX_REQUEST))
      return result.ok ? reply(200, { rule: result.rule }) : failed(result.problem)
    }
    const id = decodeURIComponent(pathname.slice(CN_WATCH_PATH.length + 1))
    if (id === '' || id.includes('/')) return reply(404, { error: 'not_found' })
    if (method === 'PUT') {
      const result = service.store.update(id, await readJson(request, MAX_REQUEST))
      return result.ok ? reply(200, { rule: result.rule }) : failed(result.problem)
    }
    if (method === 'DELETE') {
      const result = service.store.remove(id)
      if (result.ok) return reply(200, { ok: true })
      if (result.reason === 'write_failed') return reply(500, { error: 'write_failed' })
      return result.reason === 'builtin' ? reply(409, { error: 'builtin' }) : reply(404, { error: 'not_found' })
    }
    return reply(405, { error: 'method_not_allowed' })
  } catch (error) {
    if (error instanceof BodyError) return reply(error.reply.status, error.reply.body)
    throw error
  }
}
