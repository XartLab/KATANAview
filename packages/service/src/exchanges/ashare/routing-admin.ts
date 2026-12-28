// SPDX-License-Identifier: AGPL-3.0-only
// A 股能力路由的管理接口（#1614）：HTTP，过的关同按配置接的数据源（custom/admin.ts）：只给 ui 角色，别的角色一律 403。
//   GET /ashare/routing                  能力路由矩阵：每项能力一行 { id, label, default, effective, effectiveName, usable, reason?, candidates, pending }
//   PUT /ashare/routing/<能力编号>        选这项能力的数据源，请求体 {source}（数据源编号；选回内置的 ashare 就是恢复默认，永远选得上）；回改完的矩阵。
//                                         能力编号不认识 404；请求体不对 400；校验不过 422 {error, message, reason?}：
//                                         unknown_source 没有这个数据源、not_declared 它没声明这项能力、not_ready 声明了但现在没就绪（reason 写原因）。
// 能力编号：directory、bars.daily、adjustFactors、quotes、bars.minute、depth5、financials（routing.ts）。矩阵每行另有 effectiveUpstream?、lastFetch?（#3021）。
// 改完的路由马上生效于新开的取数；能力声明（SourceInfo 的 note 与各能力）经 sources.watch 推给界面。

import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson, type AdminReply } from '../../credential-admin.ts'
import type { AshareRouting } from './router.ts'
import { isAshareCapability } from './routing.ts'

export const ASHARE_ROUTING_PATH = '/ashare/routing'
/** 请求体只有一个数据源编号（≤ 64 字符，routing.ts）：1 KiB 绰绰有余。 */
const MAX_BODY = 1024

export type AshareRoutingAdmin = (request: IncomingMessage, pathname: string, role: Role) => Promise<AdminReply | null>

export function createAshareRoutingAdmin(routing: AshareRouting): AshareRoutingAdmin {
  const matrix = (): AdminReply => ({ status: 200, body: { capabilities: routing.matrix() } })

  async function route(request: IncomingMessage, pathname: string): Promise<AdminReply> {
    if (pathname === ASHARE_ROUTING_PATH) {
      if (request.method !== 'GET') return { status: 405, body: { error: 'method_not_allowed' } }
      return matrix()
    }
    const capability = pathname.slice(ASHARE_ROUTING_PATH.length + 1)
    if (!isAshareCapability(capability)) return { status: 404, body: { error: 'not_found' } }
    if (request.method !== 'PUT') return { status: 405, body: { error: 'method_not_allowed' } }
    const { source } = ((await readJson(request, MAX_BODY)) ?? {}) as { source?: unknown }
    if (typeof source !== 'string' || source === '')
      return { status: 400, body: { error: 'invalid', message: 'source is required' } }
    const result = await routing.select(capability, source)
    if (result.ok) return matrix()
    return {
      status: 422,
      body: {
        error: result.error,
        message:
          result.error === 'unknown_source'
            ? `no data source ${source}`
            : result.error === 'not_declared'
              ? `${source} does not provide ${capability}`
              : `${source} is not ready for ${capability}`,
        ...(result.error === 'not_ready' ? { reason: result.reason } : {}),
      },
    }
  }

  return async (request, pathname, role) => {
    if (pathname !== ASHARE_ROUTING_PATH && !pathname.startsWith(`${ASHARE_ROUTING_PATH}/`)) return null
    if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
    try {
      return await route(request, pathname)
    } catch (error) {
      if (error instanceof BodyError) return error.reply
      throw error
    }
  }
}
