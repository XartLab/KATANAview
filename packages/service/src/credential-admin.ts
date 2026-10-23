// SPDX-License-Identifier: AGPL-3.0-only
// 交易所密钥的配置接口（#405）：HTTP，不走 WebSocket——线上帧里不会有密钥，哪怕写错一个 op 也没有地方放。
//   GET    /credentials/<名字>   现状（保险箱可不可用、有没有存、连得上没有、原因）。**不含任何密钥，连末四位也没有**。
//   PUT    /credentials/<名字>   填 / 换：请求体 JSON，服务校验、验一次、加密存盘、连接。回现状；被拒 422，保险箱用不了 409，格式不对 400。
//   DELETE /credentials/<名字>   删掉并断开。回现状。
// 过的关同别的接口：Host、Origin、Bearer token（access.ts），跨域的页面只有被允许的来源能读到回答；PUT / DELETE 有预检。
// 只给 ui 角色（#424，决策记录 0029 第 3 节）：agent 角色的 token 连现状也读不到，一律 403 forbidden，先于找名字。
// 请求体读到上限就断，不回显：任何错误回答里都没有请求体的内容。

import type { IncomingMessage } from 'node:http'
import type { Role } from '@katanaview/market/wire'

export const CREDENTIALS_PATH = '/credentials/'
/** 请求体上限：三段密钥加起来远不到 1 KiB，留 4 KiB。 */
export const MAX_CREDENTIAL_BODY = 4096

export type AdminReply = { status: number; body: unknown }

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
    super('请求体不对')
    this.reply = reply
  }
}

const bad = (status: number, error: string, message: string): BodyError =>
  new BodyError({ status, body: { error, message } })

/** 读 JSON 请求体，读到 limit 字节就断（按数据源配置的接口也用它，#450）。格式不对抛 BodyError，回答里没有请求体的内容。 */
export async function readJson(request: IncomingMessage, limit = MAX_CREDENTIAL_BODY): Promise<unknown> {
  const type = request.headers['content-type'] ?? ''
  if (!/^application\/json\b/i.test(type)) throw bad(415, 'unsupported_media_type', '请求体要是 application/json')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request as AsyncIterable<Buffer>) {
    size += chunk.length
    // 不再往下读：node 在回答发出后会把没读完的请求体排掉，连接随后关闭。
    if (size > limit) throw bad(413, 'too_large', '请求体太大')
    chunks.push(chunk)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    throw bad(400, 'invalid', '请求体不是合法的 JSON')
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
