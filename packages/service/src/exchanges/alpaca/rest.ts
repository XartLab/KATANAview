// SPDX-License-Identifier: AGPL-3.0-only
// Alpaca REST 的客户端：只发 GET（行情、品种、日历），带 APCA-API-KEY-ID 与 APCA-API-SECRET-KEY 头。
// 管：限频排队（每分钟请求数，endpoints.ts 的出处）、429 暂停、响应头校正已用次数、错误统一成 AlpacaError，原因给人看得懂。
// 密钥只在请求头里，错误原文、日志、地址里都没有；Alpaca 回的错误正文（{code, message}）是服务器的话，截短后放进原因。
// 用 Node 自带的 fetch，不加依赖。

import { createLimiter, type Limiter } from '../limiter.ts'
import { REQUEST_HEADROOM, REQUESTS_PER_MINUTE, type AlpacaEndpoints } from './endpoints.ts'
import type { CredentialSource } from './credentials.ts'

export type ErrorKind =
  /** 还没配密钥。 */
  | 'not_configured'
  /** 401：密钥不对。 */
  | 'unauthorized'
  /** 403：套餐没有这个数据（SIP），或密钥没有这项权限。 */
  | 'forbidden'
  /** 429。 */
  | 'rate_limited'
  /** 400、404、422：请求本身被拒（符号不存在、参数不对）。 */
  | 'api'
  /** Alpaca 那头出错（5xx）。 */
  | 'server'
  /** 连不上、超时、断了。 */
  | 'network'
  /** 响应不是预期的形状。 */
  | 'format'

export class AlpacaError extends Error {
  readonly kind: ErrorKind
  readonly status?: number
  readonly retryAfterMs?: number
  /** 给线协议的结构化原因（wire 的 Upstream）：Alpaca 的错误码，没有就是 http:<状态码>。 */
  readonly upstream?: { code?: string; status?: number }
  constructor(kind: ErrorKind, message: string, extra: { status?: number; code?: number; retryAfterMs?: number } = {}) {
    super(message)
    this.name = 'AlpacaError'
    this.kind = kind
    if (extra.status !== undefined) this.status = extra.status
    if (extra.retryAfterMs !== undefined) this.retryAfterMs = extra.retryAfterMs
    const status = extra.status !== undefined && extra.status >= 400 ? extra.status : undefined
    if (extra.code !== undefined || status !== undefined)
      this.upstream = {
        code: extra.code !== undefined ? String(extra.code) : `http:${status}`,
        ...(status !== undefined ? { status } : {}),
      }
  }
}

export type RestOptions = {
  endpoints: AlpacaEndpoints
  credentials: CredentialSource
  fetch?: typeof fetch
  now?: () => number
  /** 单次请求的超时，毫秒；15 秒（同币安，没有 Alpaca 自己的数）。 */
  timeoutMs?: number
  limiter?: Limiter
  /** 429 没带 Retry-After 时暂停多久，毫秒；默认一分钟（限频窗口的长度）。 */
  defaultPauseMs?: number
}

export type RestClient = {
  /** GET；host 是行情（data）还是交易接口（trading：assets、clock、calendar，按密钥的环境走模拟或实盘）。 */
  get(
    host: 'data' | 'trading',
    path: string,
    query: Record<string, string | number | undefined>,
    signal?: AbortSignal,
  ): Promise<unknown>
  limiter: Limiter
}

const retryAfter = (response: Response): number | undefined => {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

/** Alpaca 的错误正文 {code, message}：取 message 截短，别的不要。 */
function detailOf(body: unknown): { code?: number; text: string } {
  if (typeof body !== 'object' || body === null) return { text: '' }
  const { code, message } = body as { code?: unknown; message?: unknown }
  return {
    ...(typeof code === 'number' ? { code } : {}),
    text: typeof message === 'string' ? message.slice(0, 200) : '',
  }
}

export function createRestClient(options: RestOptions): RestClient {
  const now = options.now ?? Date.now
  const fetcher = options.fetch ?? fetch
  const limiter =
    options.limiter ??
    createLimiter({ capacity: Math.floor(REQUESTS_PER_MINUTE * REQUEST_HEADROOM), windowMs: 60_000, now })

  return {
    limiter,
    async get(host, path, query, signal) {
      const credentials = options.credentials.current()
      if (!credentials) throw new AlpacaError('not_configured', '还没有配置 Alpaca 的密钥')
      const base =
        host === 'data'
          ? options.endpoints.data
          : credentials.env === 'live'
            ? options.endpoints.live
            : options.endpoints.paper
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value))
      const url = `${base}${path}${params.size > 0 ? `?${params.toString()}` : ''}`
      await limiter.acquire(1, signal)
      const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000)
      let response: Response
      try {
        response = await fetcher(url, {
          method: 'GET',
          headers: {
            accept: 'application/json',
            'APCA-API-KEY-ID': credentials.key,
            'APCA-API-SECRET-KEY': credentials.secret,
          },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
      } catch (error) {
        if (signal?.aborted) throw signal.reason
        const why = timeout.aborted
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进 AlpacaError 的原因，错误原文不翻译
            '超时'
          : error instanceof Error
            ? ((error.cause as Error | undefined)?.message ?? error.name)
            : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
              '连不上'
        throw new AlpacaError('network', `连不上 Alpaca（${why}）`)
      }
      const limit = Number(response.headers.get('x-ratelimit-limit'))
      const remaining = Number(response.headers.get('x-ratelimit-remaining'))
      if (Number.isFinite(limit) && Number.isFinite(remaining) && limit > 0 && remaining >= 0 && remaining <= limit)
        limiter.observe(limit - remaining)
      if (response.status === 429) {
        const wait = retryAfter(response) ?? options.defaultPauseMs ?? 60_000
        limiter.pause(now() + wait)
        void response.body?.cancel()
        throw new AlpacaError('rate_limited', `Alpaca 限频（HTTP 429），${Math.ceil(wait / 1000)} 秒后再试`, {
          status: 429,
          retryAfterMs: wait,
        })
      }
      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new AlpacaError(
          response.status >= 500 ? 'server' : 'format',
          `Alpaca 返回的不是 JSON（HTTP ${response.status}）`,
          { status: response.status },
        )
      }
      if (!response.ok) {
        const { code, text } = detailOf(body)
        const suffix = text ? `: ${text}` : ''
        if (response.status === 401)
          throw new AlpacaError('unauthorized', `Alpaca 不认这对密钥（HTTP 401）${suffix}`, {
            status: 401,
            ...(code !== undefined ? { code } : {}),
          })
        if (response.status === 403)
          throw new AlpacaError(
            'forbidden',
            `Alpaca 拒绝了请求（HTTP 403）：密钥没有这项权限，或套餐没有这个数据源${suffix}`,
            {
              status: 403,
              ...(code !== undefined ? { code } : {}),
            },
          )
        throw new AlpacaError(
          response.status >= 500 ? 'server' : 'api',
          `Alpaca 拒绝了请求（HTTP ${response.status}）${suffix}`,
          {
            status: response.status,
            ...(code !== undefined ? { code } : {}),
          },
        )
      }
      return body
    },
  }
}
