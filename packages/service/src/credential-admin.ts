// SPDX-License-Identifier: AGPL-3.0-only
// 密钥的配置接口：HTTP，不走 WebSocket——线上帧里不会有密钥，哪怕写错一个 op 也没有地方放。
// 按配置接的数据源的 token：
//   GET    /credentials/<名字>   现状（保险箱可不可用、有没有存）。**不含任何密钥，连末四位也没有**。
//   PUT    /credentials/<名字>   填 / 换。DELETE 删掉。
// 交易所连接（#1456，每个连接一个保险箱名 conn-<id>）：
//   GET    /connections            全部连接：保险箱状态加每个连接的元数据与现状。**不含任何密钥，连末四位也没有**。
//   GET    /connections/<id>       一个连接的现状；没存过 404。
//   PUT    /connections/<id>       存：请求体 {provider, env, apiKey, apiSecret, passphrase}，**密钥只经这一次写入**。服务先向提供方发一次只读请求验，
//                                  没过什么也不存：422 带 {error: 类, message, code?, field?, detail?}（code 是交易所的错误码，field 是出错指向的输入：apiKey / apiSecret / passphrase / env / network，detail 是交易所原话，#1650）；保险箱用不了 409；格式不对 400。过了回 {connection, warnings}。
//   DELETE /connections/<id>       删密钥；没存过也 200。回全部连接。
//   POST   /connections/<id>/connect     连上（#1484）：账户通道空着就接它，不然排在已经连上的后面。不动保险箱。回这一行的现状；没存过 404，实盘 409。
//   POST   /connections/<id>/disconnect  断开：账户通道不再用它的密钥发请求，保险箱里的密钥原样留着；通道让给下一个连上的。回这一行的现状。
//   POST   /connections/validate   只验不存：请求体同 PUT。回 200 {ok: true, permissions, warnings} 或 {ok: false, error: 类, message}；格式不对 400。
// 错误类（error）：invalid 格式不对、rejected 被拒（无效的 key、口令错、签名错……）、permission 权限不够、clock_skew 本机时间对不上、
// ip_not_allowed IP 不在白名单、env_mismatch 密钥与所选环境不符、vault_unavailable 保险箱用不了、network 连不上提供方、other 其余；
// 服务不认调用方的 token 是 401（unauthorized，access.ts），agent 角色是 403。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts），跨域的页面只有被允许的来源能读到回答；PUT / DELETE 有预检。
// 只给 ui 角色（#424，决策记录 0029 第 3 节）：agent 角色的 token 连现状也读不到，一律 403 forbidden，先于找名字。
// 请求体读到上限就断，不回显：任何错误回答里都没有请求体的内容。

import type { IncomingMessage } from 'node:http'
import type { Message } from '@katanaview/market/wire/message'
import type { Role } from '@katanaview/market/wire/trading'

export const CREDENTIALS_PATH = '/credentials/'
/** 请求体上限：三段密钥加起来远不到 1 KiB，留 4 KiB。 */
export const MAX_CREDENTIAL_BODY = 4096

export type AdminReply = { status: number; body: unknown }

export type AdminRoute = (request: IncomingMessage, pathname: string, role: Role) => Promise<AdminReply | null>

/** 几族管理路径合成一个：谁先认得这条路径谁答；server.ts 的 ashareRouting 口子只有一个，A 股的路由与本地通达信两族路径靠它合并。 */
export const firstAdmin =
  (...routes: readonly AdminRoute[]): AdminRoute =>
  async (request, pathname, role) => {
    for (const route of routes) {
      const reply = await route(request, pathname, role)
      if (reply) return reply
    }
    return null
  }

export const CONNECTIONS_PATH = '/connections'

/** 交易所连接的管理（#1456）；routeConnections 只管 HTTP，怎么存、怎么验在实现里。 */
export type ConnectionAdmin = {
  list(): unknown
  /** 没存过是 null。 */
  get(id: string): unknown
  /** body 是解析过的 JSON（形状没校验）。 */
  put(id: string, body: unknown): Promise<AdminReply>
  delete(id: string): Promise<AdminReply>
  /** 连上 / 断开账户通道（不动密钥）。 */
  connect(id: string): AdminReply
  disconnect(id: string): AdminReply
  validate(body: unknown): Promise<AdminReply>
}

export type CredentialAdmin = {
  /** 路径里的名字（okx）。 */
  readonly name: string
  status(): unknown
  /** body 是解析过的 JSON（形状没校验）。 */
  configure(body: unknown): Promise<AdminReply>
  clear(): Promise<AdminReply>
}

export class BodyError extends Error {
  readonly reply: AdminReply
  constructor(reply: AdminReply) {
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 异常消息，不翻
    super('请求体不对')
    this.reply = reply
  }
}

const bad = (status: number, error: string, message: Message): BodyError =>
  new BodyError({ status, body: { error, message } })

/** 读 JSON 请求体，读到 limit 字节就断（按数据源配置的接口也用它，#450）。格式不对抛 BodyError，回答里没有请求体的内容。 */
export async function readJson(request: IncomingMessage, limit = MAX_CREDENTIAL_BODY): Promise<unknown> {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\b/i.test(type))
    throw bad(
      415,
      'unsupported_media_type',
      /*i18n*/ { id: 'service.admin.needJson', message: '请求体要是 application/json' },
    )
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    // 不再往下读：node 在回答发出后会把没读完的请求体排掉，连接随后关闭。
    if (size > limit) throw bad(413, 'too_large', /*i18n*/ { id: 'service.admin.tooLarge', message: '请求体太大' })
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw bad(400, 'invalid', /*i18n*/ { id: 'service.admin.notJson', message: '请求体不是合法的 JSON' })
  }
}

/** 不是这一族的路径返回 null（交给别的路由）。 */
export async function routeCredentials(
  admins: readonly CredentialAdmin[] | (() => readonly CredentialAdmin[]),
  request: IncomingMessage,
  pathname: string,
  role: Role,
): Promise<AdminReply | null> {
  if (!pathname.startsWith(CREDENTIALS_PATH)) return null
  if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
  const admin = (typeof admins === 'function' ? admins() : admins).find(
    (item) => `${CREDENTIALS_PATH}${item.name}` === pathname,
  )
  if (!admin) return { status: 404, body: { error: 'not_found' } }
  switch (request.method) {
    case 'GET':
      return { status: 200, body: admin.status() }
    case 'PUT':
      try {
        return await admin.configure(await readJson(request))
      } catch (error) {
        if (error instanceof BodyError) return error.reply
        throw error
      }
    case 'DELETE':
      return admin.clear()
    default:
      return { status: 405, body: { error: 'method_not_allowed' } }
  }
}

/** 连接 id 的规矩（保险箱的名字是 conn-<id>）；validate 留给验证的路径。 */
const ID = /^[a-z][a-z0-9-]{0,42}$/

/** 不是这一族的路径返回 null（交给别的路由）。 */
export async function routeConnections(
  admin: ConnectionAdmin | undefined,
  request: IncomingMessage,
  pathname: string,
  role: Role,
): Promise<AdminReply | null> {
  if (pathname !== CONNECTIONS_PATH && !pathname.startsWith(`${CONNECTIONS_PATH}/`)) return null
  if (role !== 'ui') return { status: 403, body: { error: 'forbidden' } }
  if (!admin) return { status: 404, body: { error: 'not_found' } }
  const method = request.method
  if (pathname === CONNECTIONS_PATH)
    return method === 'GET'
      ? { status: 200, body: admin.list() }
      : { status: 405, body: { error: 'method_not_allowed' } }
  const tail = pathname.slice(CONNECTIONS_PATH.length + 1)
  const action = /^([^/]+)\/(connect|disconnect)$/.exec(tail)
  const id = action ? action[1]! : tail
  try {
    if (action && ID.test(id) && id !== 'validate')
      return method === 'POST'
        ? action[2] === 'connect'
          ? admin.connect(id)
          : admin.disconnect(id)
        : { status: 405, body: { error: 'method_not_allowed' } }
    if (id === 'validate')
      return method === 'POST'
        ? await admin.validate(await readJson(request))
        : { status: 405, body: { error: 'method_not_allowed' } }
    if (!ID.test(id) || id === 'validate')
      return {
        status: 400,
        body: {
          error: 'invalid',
          message: /*i18n*/ {
            id: 'service.admin.badConnectionId',
            message: '连接 id 要小写字母开头，只含小写字母、数字、短横线，最长 43',
          },
        },
      }
    switch (method) {
      case 'GET': {
        const row = admin.get(id)
        return row === null ? { status: 404, body: { error: 'not_found' } } : { status: 200, body: row }
      }
      case 'PUT':
        return await admin.put(id, await readJson(request))
      case 'DELETE':
        return await admin.delete(id)
      default:
        return { status: 405, body: { error: 'method_not_allowed' } }
    }
  } catch (error) {
    if (error instanceof BodyError) return error.reply
    throw error
  }
}
