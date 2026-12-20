// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import type { ServiceEndpoint } from '../service/local-service'

// 「本地通达信」连接的 vipdoc 路径怎么交给本机服务（#1616）：路径只存在服务里（数据目录的 tdx-local.json），前端偏好里不留一份，免得两边对不上；
// 编辑时从服务读现在的路径。接口形状是服务定的（packages/service/src/exchanges/tdx-local/admin.ts 的注释，服务的包不进前端依赖图，回答的形状在这里自己校验）：
//   GET    /tdx-local   {path, state, reason?}；state 是 not_configured / ready / error（填了但现在不能用，reason 是原因）
//   PUT    /tdx-local   {path} → 服务先校验（存在、能读、像 vipdoc），没过什么也不存：422 {error, message}；过了回现状（path 是解析后的 vipdoc 路径）
//   DELETE /tdx-local   删掉路径

export type TdxLocalState = { path: string | null; state: 'not_configured' | 'ready' | 'error'; reason?: string }
export type TdxLocalResult = ({ ok: true } & TdxLocalState) | { ok: false; message: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : isMessage(value) ? translateText(value) : undefined

function parseState(json: unknown): TdxLocalState | null {
  if (!isRecord(json)) return null
  const { path, state } = json
  if (path !== null && typeof path !== 'string') return null
  if (state !== 'not_configured' && state !== 'ready' && state !== 'error') return null
  const reason = text(json.reason)
  return { path, state, ...(reason === undefined ? {} : { reason }) }
}

export async function callTdxLocal(
  endpoint: ServiceEndpoint,
  method: 'GET' | 'PUT' | 'DELETE',
  path?: string,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<TdxLocalResult> {
  let reply: Response
  try {
    reply = await fetchImpl(`${endpoint.url}/tdx-local`, {
      method,
      headers: {
        Authorization: `Bearer ${endpoint.token}`,
        ...(path === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      ...(path === undefined ? {} : { body: JSON.stringify({ path }) }),
      cache: 'no-store',
    })
  } catch {
    return { ok: false, message: t`连不上本机服务` }
  }
  let json: unknown = null
  try {
    json = await reply.json()
  } catch {
    // 不是 JSON：按状态码处理
  }
  if (reply.status === 401 || reply.status === 403)
    return { ok: false, message: t`本机服务不认这个界面（服务重启过？）` }
  if (reply.status === 200) {
    const state = parseState(json)
    if (state) return { ok: true, ...state }
  }
  const message = isRecord(json) ? text(json.message) : undefined
  return { ok: false, message: message ?? t`本机服务回了 ${reply.status}` }
}
