// SPDX-License-Identifier: AGPL-3.0-only
// 本机服务的访问控制：Host、Origin、token 三关，一个判断函数，HTTP 请求与以后的 WebSocket 升级共用（决策记录 0020）。
// 做法照 OpenChart 的 server/index.ts localAccess（longsurf-ai/openchart，2026-10-16 读，Apache-2.0 改版；只照思路自己写，没有抄代码）：
// - Host 必须是 127.0.0.1:<实际端口>：挡 DNS 重绑定（别人的域名解析到 127.0.0.1 时，Host 是他的域名）；
// - Origin 必须在允许的清单里（逐个全等）：挡浏览器里别的网页跨站调本机服务；没有 Origin 的请求也拒；
// - token 每次启动随机、走 Authorization: Bearer，不接受查询串（查询串会进日志与历史记录）。
// 预检（OPTIONS）带不了凭据，只过 Host 与 Origin 两关。
// WebSocket 升级请求带不了 Authorization 头（浏览器的 WebSocket 构造函数不让），token 又不许进查询串：所以先用 Bearer 走 HTTP
// 换一张一次性票据（TicketStore：10 秒、只能用一次、绑定来源），再经 Sec-WebSocket-Protocol 出示；升级时只过 Host、Origin 两关加票据（#324）。
// 不照 TSP（CORS 全开、不设密码时本机免鉴权）：那样浏览器里任意网页都能调本机服务。

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import type { Role } from '@katanaview/market/wire/trading'

export const MIN_TOKEN_LENGTH = 32

/** 每次启动一个新 token：32 个随机字节，base64url（43 个字符）。 */
export const generateToken = (): string => randomBytes(32).toString('base64url')

/** 来源只认「协议://主机[:端口]」，不带路径、结尾斜杠、通配符；自定义协议（katana://app）也是这个形状。 */
const ORIGIN_SHAPE = /^[a-z][a-z0-9+.-]*:\/\/[^/\s*?#]+$/

export type Rejection = { ok: false; status: 401 | 403; reason: 'host' | 'origin' | 'token' | 'ticket' }

/** 谁在说话：运行的 token 是 main；开发 / 测试入口的车道有自己的 token，对应车道的名字（见 dev/lanes.ts）。 */
export type Principal = string
export const MAIN_PRINCIPAL: Principal = 'main'

/**
 * 一个凭据对应「谁」和「什么角色」（决策记录 0029 第 3 节）：运行的 token 是 ui（外壳或开发服务器交给界面的那个）；
 * 另发的 Agent 凭据是 agent（只有测试车道造得出，这一票没有对外发凭据的入口）。角色由凭据定，不看请求里自称的。
 */
export type Credential = { principal: Principal; role: Role }

export type Decision = { ok: true; preflight: boolean; principal: Principal; role: Role } | Rejection

export type AccessRequest = {
  method: string | undefined
  host: string | undefined
  origin: string | undefined
  authorization: string | undefined
}

export type Access = {
  /** 这个请求放不放行；port 是服务实际监听的端口（随机端口，监听后才知道）。 */
  check(request: AccessRequest, port: number): Decision
  /** WebSocket 升级只过 Host、Origin 两关（票据在后面验）。 */
  checkUpgrade(request: Pick<AccessRequest, 'host' | 'origin'>, port: number): Rejection | { ok: true }
  /** 来源在不在允许的清单里（回 CORS 头用）。 */
  allowsOrigin(origin: string | undefined): boolean
}

const digest = (value: string) => createHash('sha256').update(value).digest()

export type AccessOptions = {
  token: string
  allowedOrigins: readonly string[]
  /** 别的 token（开发 / 测试入口的车道）对应谁、什么角色；不认识返回 null。运行的 token 不走这里。 */
  resolveToken?: (presented: string) => Credential | null
}

export function createAccess({ token, allowedOrigins, resolveToken }: AccessOptions): Access {
  if (token.length < MIN_TOKEN_LENGTH) throw new Error(`token 太短（至少 ${MIN_TOKEN_LENGTH} 个字符）`)
  if (allowedOrigins.length === 0) throw new Error('allowedOrigins 不能为空')
  for (const origin of allowedOrigins)
    if (origin === 'null' || !ORIGIN_SHAPE.test(origin)) throw new Error(`不是合法的来源：${origin}`)
  const origins = new Set(allowedOrigins)
  // 比摘要而不是比原文：长度不同也不会提前返回，不泄露 token 的长度与前缀。
  const secret = digest(token)

  const allowsOrigin = (origin: string | undefined) => origin !== undefined && origins.has(origin)

  const checkUpgrade: Access['checkUpgrade'] = (request, port) => {
    if (request.host !== `127.0.0.1:${port}`) return { ok: false, status: 403, reason: 'host' }
    if (!allowsOrigin(request.origin)) return { ok: false, status: 403, reason: 'origin' }
    return { ok: true }
  }

  return {
    allowsOrigin,
    checkUpgrade,
    check(request, port) {
      const gate = checkUpgrade(request, port)
      if (!gate.ok) return gate
      if (request.method === 'OPTIONS') return { ok: true, preflight: true, principal: MAIN_PRINCIPAL, role: 'ui' }
      const bearer = request.authorization
      const presented = bearer?.startsWith('Bearer ') ? bearer.slice('Bearer '.length) : ''
      if (presented === '') return { ok: false, status: 401, reason: 'token' }
      if (timingSafeEqual(digest(presented), secret))
        return { ok: true, preflight: false, principal: MAIN_PRINCIPAL, role: 'ui' }
      const credential = resolveToken?.(presented) ?? null
      if (credential === null) return { ok: false, status: 401, reason: 'token' }
      return { ok: true, preflight: false, ...credential }
    },
  }
}

// ---- 一次性票据 ----

/** 票据多久过期：换到手就该马上拿去升级，10 秒绰绰有余。 */
export const TICKET_TTL_MS = 10_000
/** 同时最多多少张没用掉的票据（挡着有人不停地换）：超了丢最旧的。 */
const MAX_OUTSTANDING_TICKETS = 64

/** 票据带的凭据：WebSocket 的是说话的人与角色（Credential）；MCP 事件流的（#2778）是令牌名、范围与事件范围。 */
export type TicketStore<C extends object = Credential> = {
  /** 发一张票据，绑定这个来源与说话的人、角色。 */
  issue(origin: string, credential: C): { ticket: string; expiresIn: number }
  /** 出示票据：只要出示过就作废（对不对来源都一样），所以猜、重放都没有第二次机会。来源与签发时一致、没过期才返回签发时的人与角色。 */
  redeem(ticket: string, origin: string | undefined): C | null
  /** 还没用掉的票据数（测试用）。 */
  size(): number
}

export function createTicketStore<C extends object = Credential>({
  now = Date.now,
  ttlMs = TICKET_TTL_MS,
}: { now?: () => number; ttlMs?: number } = {}): TicketStore<C> {
  // 按票据的摘要存：查表的是摘要，不是出示的原文。Map 保持插入顺序，最旧的在前。
  const tickets = new Map<string, { origin: string; credential: C; expires: number }>()
  const key = (ticket: string) => digest(ticket).toString('base64url')
  return {
    issue(origin, credential) {
      const ticket = randomBytes(32).toString('base64url')
      const at = now()
      for (const [stored, entry] of tickets) if (entry.expires <= at) tickets.delete(stored)
      while (tickets.size >= MAX_OUTSTANDING_TICKETS) tickets.delete(tickets.keys().next().value as string)
      tickets.set(key(ticket), { origin, credential: { ...credential }, expires: at + ttlMs })
      return { ticket, expiresIn: Math.round(ttlMs / 1000) }
    },
    redeem(ticket, origin) {
      const id = key(ticket)
      const entry = tickets.get(id)
      if (!entry) return null
      tickets.delete(id)
      return entry.expires > now() && entry.origin === origin ? entry.credential : null
    },
    size: () => tickets.size,
  }
}
