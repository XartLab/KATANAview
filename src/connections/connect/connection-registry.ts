// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { parseConnections, type Connection } from './connection'
import type { ServiceEndpoint } from '../service/local-service'

// 连接列表在本机服务里（#1688，决策记录 0037）：界面经这几个 HTTP 调用读和改，浏览器不存。接口形状见 packages/service/src/connection-list.ts
// （服务的包不进前端依赖图，回答的形状在这里自己校验）。每个调用都回全部连接。
//   GET    /connection-list
//   PUT    /connection-list/<id>      {name, autoName?, provider, env, autoConnect, fields}：加 / 改
//   POST   /connection-list/<id>/on   {on}：连上 / 断开（OKX 模拟盘同时连上 / 断开账户通道）
//   DELETE /connection-list/<id>

export type RegistryResult = { ok: true; connections: Connection[] } | { ok: false; message: string }

export type ConnectionRegistry = {
  list(): Promise<RegistryResult>
  put(connection: Connection): Promise<RegistryResult>
  setOn(id: string, on: boolean): Promise<RegistryResult>
  remove(id: string): Promise<RegistryResult>
}

const PATH = '/connection-list'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function describe(status: number, error: unknown): string {
  switch (error) {
    case 'not_found':
      return t`没有这个连接`
    case 'too_many':
      return t`连接太多了：先删掉不用的`
    case 'not_connectable':
      return t`这个连接的密钥读不出来：点「设置」重新填一次 Key`
    case 'invalid':
      return t`连接的内容不对`
    default:
      return t`本机服务回了 ${status}`
  }
}

export function createConnectionRegistry(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): ConnectionRegistry {
  async function call(
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<RegistryResult> {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
    if (reply.status !== 200) return { ok: false, message: describe(reply.status, isRecord(json) ? json.error : null) }
    const connections = isRecord(json) ? parseConnections(json.connections) : null
    return connections ? { ok: true, connections } : { ok: false, message: t`本机服务的回答看不懂` }
  }
  const at = (id: string) => `${PATH}/${encodeURIComponent(id)}`
  return {
    list: () => call('GET', PATH),
    put: (connection) =>
      call('PUT', at(connection.id), {
        name: connection.name,
        ...(connection.autoName ? { autoName: true } : {}),
        provider: connection.provider,
        env: connection.env,
        autoConnect: connection.autoConnect,
        fields: connection.fields,
      }),
    setOn: (id, on) => call('POST', `${at(id)}/on`, { on }),
    remove: (id) => call('DELETE', at(id)),
  }
}
