// SPDX-License-Identifier: AGPL-3.0-only
import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson, type AdminReply } from '../credential-admin.ts'
import { parseRefreshPatch, RefreshError, type RefreshStore } from './settings.ts'

// 行情刷新设置的配置接口（#2926），HTTP：只给 ui 角色，agent 角色一律 403；过的关同别的接口（access.ts：Host、Origin、Bearer token）。
//   GET /refresh/settings   现状：{settings, persistent}；persistent 假是没有数据目录，设置只在这次运行里有效。
//   PUT /refresh/settings   请求体只写要改的项（形状见 settings.ts 的 RefreshPatch），存并生效，回改完的现状；
//                           格式不对（间隔不是 3–60 的整数、开关不是布尔、多了不认识的项）400，写盘失败 500。

export const REFRESH_PATH = '/refresh/settings'

export type RefreshAdmin = Pick<RefreshStore, 'state' | 'update'>

/** 不是这一族的路径返回 null（交给别的路由）。 */
export async function routeRefresh(
  refresh: RefreshAdmin | undefined,
  request: IncomingMessage,
  pathname: string,
  role: Role,
): Promise<AdminReply | null> {
  if (pathname !== REFRESH_PATH) return null
  if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
  if (!refresh) return { status: 404, body: { error: 'not_found' } }
  if (request.method === 'GET') return { status: 200, body: refresh.state() }
  if (request.method !== 'PUT') return { status: 405, body: { error: 'method_not_allowed' } }
  try {
    const parsed = parseRefreshPatch(await readJson(request))
    if (!parsed.ok) return { status: 400, body: { error: 'invalid', message: parsed.message } }
    refresh.update(parsed.patch)
    return { status: 200, body: refresh.state() }
  } catch (error) {
    if (error instanceof BodyError) return error.reply
    if (error instanceof RefreshError) return { status: 500, body: { error: 'write_failed', message: error.text } }
    throw error
  }
}
