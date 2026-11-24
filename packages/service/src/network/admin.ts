// SPDX-License-Identifier: AGPL-3.0-only
import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire/trading'
import { BodyError, readJson, type AdminReply } from '../credential-admin.ts'
import { NetworkError, type Network } from './network.ts'
import { parseProxyUpdate } from './proxy-config.ts'

// 网络（代理）设置的配置接口（#1609），HTTP，不走 WebSocket：代理的用户名和密码只经 PUT 写一次，之后谁也读不回来。
//   GET  /network/proxy        现状：模式、自定义的类型 / 主机 / 端口、凭据存没存（none / saved / unreadable）、保险箱状态、现在实际走哪里。**没有用户名和密码**。
//   PUT  /network/proxy        存并生效：{mode: 'system' | 'none' | 'custom', type, host, port, auth}；auth 不给是保留原来的凭据，null 清掉，
//                              {username, password} 换掉。保险箱用不了又要存凭据 409；格式不对 400。回现状。
//   POST /network/proxy/test   不存，只试：请求体同 PUT（界面表单里现填的）；没有 mode（{}）就试现在的设置。连一次 OKX 的公开时间接口，
//                              回 200 {ok: true, latencyMs} 或 {ok: false, error, message}。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts）；只给 ui 角色，agent 角色一律 403。请求体读到上限就断，错误回答里没有请求体的内容。

export const NETWORK_PROXY_PATH = '/network/proxy'

export type NetworkAdmin = Pick<Network, 'state' | 'update' | 'test'>

const bad = (reply: AdminReply): BodyError => new BodyError(reply)

/** 不是这一族的路径返回 null（交给别的路由）。 */
export async function routeNetwork(
  network: NetworkAdmin | undefined,
  request: IncomingMessage,
  pathname: string,
  role: Role,
): Promise<AdminReply | null> {
  if (pathname !== NETWORK_PROXY_PATH && pathname !== `${NETWORK_PROXY_PATH}/test`) return null
  if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
  if (!network) return { status: 404, body: { error: 'not_found' } }
  const method = request.method
  try {
    if (pathname === NETWORK_PROXY_PATH) {
      if (method === 'GET') return { status: 200, body: network.state() }
      if (method !== 'PUT') return { status: 405, body: { error: 'method_not_allowed' } }
      const parsed = parseProxyUpdate(await readJson(request))
      if (!parsed.ok) throw bad({ status: 400, body: { error: 'invalid', message: parsed.message } })
      try {
        return { status: 200, body: network.update(parsed.update) }
      } catch (error) {
        if (error instanceof NetworkError)
          return {
            status: error.code === 'vault_unavailable' ? 409 : 500,
            body: { error: error.code, message: error.text },
          }
        throw error
      }
    }
    if (method !== 'POST') return { status: 405, body: { error: 'method_not_allowed' } }
    const body = await readJson(request)
    const current = typeof body === 'object' && body !== null && !('mode' in body)
    const parsed = current ? null : parseProxyUpdate(body)
    if (parsed && !parsed.ok) throw bad({ status: 400, body: { error: 'invalid', message: parsed.message } })
    return { status: 200, body: await network.test(parsed?.update) }
  } catch (error) {
    if (error instanceof BodyError) return error.reply
    throw error
  }
}
