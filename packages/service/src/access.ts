// 本机服务的访问控制：Host、Origin、token 三关，一个判断函数，HTTP 请求与以后的 WebSocket 升级共用（决策记录 0020）。
// 做法照 OpenChart 的 server/index.ts localAccess（longsurf-ai/openchart，2026-10-16 读，Apache-2.0 改版；只照思路自己写，没有抄代码）：
// - Host 必须是 127.0.0.1:<实际端口>：挡 DNS 重绑定（别人的域名解析到 127.0.0.1 时，Host 是他的域名）；
// - Origin 必须在允许的清单里（逐个全等）：挡浏览器里别的网页跨站调本机服务；没有 Origin 的请求也拒；
// - token 每次启动随机、走 Authorization: Bearer，不接受查询串（查询串会进日志与历史记录）。
// 预检（OPTIONS）带不了凭据，只过 Host 与 Origin 两关。
// 不照 TSP（CORS 全开、不设密码时本机免鉴权）：那样浏览器里任意网页都能调本机服务。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

export const MIN_TOKEN_LENGTH = 32

/** 每次启动一个新 token：32 个随机字节，base64url（43 个字符）。 */
export const generateToken = (): string => randomBytes(32).toString('base64url')

/** 来源只认「协议://主机[:端口]」，不带路径、结尾斜杠、通配符；自定义协议（katana://app）也是这个形状。 */
const ORIGIN_SHAPE = /^[a-z][a-z0-9+.-]*:\/\/[^/\s*?#]+$/

export type Rejection = { ok: false; status: 401 | 403; reason: 'host' | 'origin' | 'token' }
export type Decision = { ok: true; preflight: boolean } | Rejection

export type AccessRequest = {
  method: string | undefined
  host: string | undefined
  origin: string | undefined
  authorization: string | undefined
}

export type Access = {
  /** 这个请求放不放行；port 是服务实际监听的端口（随机端口，监听后才知道）。 */
  check(request: AccessRequest, port: number): Decision
  /** 来源在不在允许的清单里（回 CORS 头用）。 */
  allowsOrigin(origin: string | undefined): boolean
}

const digest = (value: string) => createHash('sha256').update(value).digest()

export function createAccess({ token, allowedOrigins }: { token: string; allowedOrigins: readonly string[] }): Access {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`token 太短（至少 ${MIN_TOKEN_LENGTH} 个字符）`)
  if (allowedOrigins.length === 0) throw new Error('allowedOrigins 不能为空')
  for (const origin of allowedOrigins)
    if (origin === 'null' || !ORIGIN_SHAPE.test(origin)) throw new Error(`不是合法的来源：${origin}`)
  const origins = new Set(allowedOrigins)
  // 比摘要而不是比原文：长度不同也不会提前返回，不泄露 token 的长度与前缀。
  const secret = digest(token)

  const allowsOrigin = (origin: string | undefined) => origin !== undefined && origins.has(origin)

  return {
    allowsOrigin,
    check(request, port) {
      if (request.host !== `127.0.0.1:${port}`) return { ok: false, status: 403, reason: 'host' }
      if (!allowsOrigin(request.origin)) return { ok: false, status: 403, reason: 'origin' }
      if (request.method === 'OPTIONS') return { ok: true, preflight: true }
      const bearer = request.authorization
      const presented = bearer?.startsWith('Bearer ') ? bearer.slice('Bearer '.length) : ''
      if (presented === '' || !timingSafeEqual(digest(presented), secret))
        return { ok: false, status: 401, reason: 'token' }
      return { ok: true, preflight: false }
    },
  }
}
