// SPDX-License-Identifier: AGPL-3.0-only
// 币安公开 REST 的客户端：只发 GET，不带任何认证头（公开行情接口不要 Key，代码里也没有签名）。
// 管：按权重限频（排队）、响应头校正已用权重、429 / 418 / 451 / 403 / 5xx / 币安的错误体统一成 BinanceError，让上层给人看得懂的原因。
// 用 Node 自带的 fetch，不加依赖。

import { createLimiter, type Limiter } from '../limiter.ts'
import { DEFAULT_WEIGHT_LIMIT, REST_PATHS, WEIGHT_HEADROOM } from './endpoints.ts'
import type { BinanceProduct } from './symbols.ts'

export type ErrorKind =
  /** 429：超过请求频率。 */
  | 'rate_limited'
  /** 418：因为 429 之后还继续发，IP 被临时封禁。 */
  | 'banned'
  /** 451 / 403：地区限制或被防火墙拦下。 */
  | 'blocked'
  /** 币安返回了 {code, msg}（品种不存在一类）。 */
  | 'api'
  /** 币安那头出错（5xx）。 */
  | 'server'
  /** 连不上、超时、断了。 */
  | 'network'
  /** 响应不是预期的形状。 */
  | 'format'

/** 币安请求失败；message 是给人看的中文原因，会原样出现在面板的状态提示里。 */
export class BinanceError extends Error {
  readonly kind: ErrorKind
  readonly status?: number
  readonly code?: number
  /** 建议多久以后再试，毫秒（429、418 来自 Retry-After）。 */
  readonly retryAfterMs?: number
  /**
   * 给线协议的结构化原因（wire 的 Upstream，#1670）：币安自己的错误码，没有就是 `http:<状态码>`；前端按它出排障的话，不解析 message。
   * 连不上、格式不对这类没有状态码的不带。
   */
  readonly upstream?: { code?: string; status?: number }
  constructor(kind: ErrorKind, message: string, extra: { status?: number; code?: number; retryAfterMs?: number } = {}) {
    super(message)
    this.name = 'BinanceError'
    this.kind = kind
    if (extra.status !== undefined) this.status = extra.status
    if (extra.code !== undefined) this.code = extra.code
    if (extra.retryAfterMs !== undefined) this.retryAfterMs = extra.retryAfterMs
    // 只有对方拒绝了（状态码 4xx / 5xx，或回了币安的错误码）才算上游原因；200 但格式不对的不算。
    const status = extra.status !== undefined && extra.status >= 400 ? extra.status : undefined
    if (extra.code !== undefined || status !== undefined)
      this.upstream = {
        code: extra.code !== undefined ? String(extra.code) : `http:${status}`,
        ...(status !== undefined ? { status } : {}),
      }
  }
}

export type RestOptions = {
  product: BinanceProduct
  base: string
  fetch?: typeof fetch
  now?: () => number
  /** 单次请求的超时，毫秒。 */
  timeoutMs?: number
  /** 默认按产品的权重上限乘余量；测试里给小的。 */
  limiter?: Limiter
  /** 429 没带 Retry-After 时暂停多久，毫秒。 */
  defaultPauseMs?: number
}

export type RestClient = {
  /** GET path?query；weight 是这条请求的权重。signal 取消时请求中止，排队的退出。 */
  get(
    path: string,
    query: Record<string, string | number | undefined>,
    weight: number,
    signal?: AbortSignal,
  ): Promise<unknown>
  limiter: Limiter
}

const retryAfter = (response: Response): number | undefined => {
  const seconds = Number(response.headers.get('retry-after'))
  return Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : undefined
}

const clock = (at: number) => new Date(at).toLocaleTimeString('zh-CN', { hour12: false })

function pauseError(status: 418 | 429, until: number, at: number) {
  const retryAfterMs = until - at
  return status === 429
    ? new BinanceError('rate_limited', `币安限频（HTTP 429），${Math.ceil(retryAfterMs / 1000)} 秒后再试`, {
        status,
        retryAfterMs,
      })
    : new BinanceError('banned', `币安暂时封了这个 IP（HTTP 418），${clock(until)} 前不会再发请求`, {
        status,
        retryAfterMs,
      })
}

export function createRestClient(options: RestOptions): RestClient {
  const now = options.now ?? Date.now
  const fetcher = options.fetch ?? fetch
  const paths = REST_PATHS[options.product]
  let pauseStatus: 418 | 429 = 418
  const limiter =
    options.limiter ??
    createLimiter({
      capacity: Math.floor(DEFAULT_WEIGHT_LIMIT[options.product] * WEIGHT_HEADROOM),
      windowMs: 60_000,
      now,
    })

  return {
    limiter,
    async get(path, query, weight, signal) {
      // #3019：目录与全市场报价合并现货和永续。单边暂停时沿用该边的错误，让另一边先显示。
      // 普通权重排队及单品种请求仍走 acquire，不能提前解除交易所的暂停。
      if (path === paths.exchangeInfo || path === paths.ticker24hr) {
        signal?.throwIfAborted()
        const { pausedUntil } = limiter.state()
        const at = now()
        if (pausedUntil > at) throw pauseError(pauseStatus, pausedUntil, at)
      }
      const params = new URLSearchParams()
      for (const [key, value] of Object.entries(query)) if (value !== undefined) params.set(key, String(value))
      const url = `${options.base}${path}${params.size > 0 ? `?${params.toString()}` : ''}`
      await limiter.acquire(weight, signal)
      const timeout = AbortSignal.timeout(options.timeoutMs ?? 15_000)
      let response: Response
      try {
        response = await fetcher(url, {
          method: 'GET',
          headers: { accept: 'application/json' },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        })
      } catch (error) {
        if (signal?.aborted) throw signal.reason
        const why = timeout.aborted
          ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 拼进 BinanceError 的原因，错误原文不翻译
            '超时'
          : error instanceof Error
            ? ((error.cause as Error | undefined)?.message ?? error.message)
            : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
              '连不上'
        throw new BinanceError('network', `连不上币安（${why}）`)
      }
      const used = Number(response.headers.get('x-mbx-used-weight-1m'))
      if (Number.isFinite(used) && used > 0) limiter.observe(used)
      if (response.status === 429 || response.status === 418) {
        const wait = retryAfter(response) ?? options.defaultPauseMs ?? 60_000
        const at = now()
        if (at + wait >= limiter.state().pausedUntil) pauseStatus = response.status
        limiter.pause(at + wait)
        void response.body?.cancel()
        throw pauseError(response.status, at + wait, at)
      }
      if (response.status === 451 || response.status === 403) {
        void response.body?.cancel()
        throw new BinanceError(
          'blocked',
          response.status === 451
            ? '币安不允许这个网络所在的地区访问（HTTP 451）'
            : '币安的防火墙拦下了请求（HTTP 403）：可能是地区限制，也可能是请求太频繁',
          { status: response.status },
        )
      }
      let body: unknown
      try {
        body = await response.json()
      } catch {
        throw new BinanceError(
          response.status >= 500 ? 'server' : 'format',
          `币安返回的不是 JSON（HTTP ${response.status}）`,
          { status: response.status },
        )
      }
      if (!response.ok) {
        const { code, msg } = (body ?? {}) as { code?: unknown; msg?: unknown }
        const detail = typeof msg === 'string' ? msg : ''
        throw new BinanceError(
          response.status >= 500 ? 'server' : 'api',
          `币安拒绝了请求（HTTP ${response.status}${typeof code === 'number' ? `，${code}` : ''}）${detail ? `：${detail}` : ''}`,
          { status: response.status, ...(typeof code === 'number' ? { code } : {}) },
        )
      }
      return body
    },
  }
}

/**
 * 遇到可以等一等再试的错误（限频、币安那头出错、网络）重试，最多 attempts 次；别的错误（参数不对、封禁、地区限制）直接抛。
 * 给不能让用户去点重试的内部调用用：订单簿快照、重连后补历史。等的时间按 Retry-After，没有就按 backoffMs。
 */
export async function withRetry<T>(
  run: () => Promise<T>,
  options: {
    attempts: number
    backoffMs: number
    signal?: AbortSignal
    sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  },
): Promise<T> {
  const sleep = options.sleep ?? defaultSleep
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await run()
    } catch (error) {
      const again =
        error instanceof BinanceError &&
        ['rate_limited', 'server', 'network'].includes(error.kind) &&
        attempt < options.attempts
      if (!again || options.signal?.aborted) throw error
      await sleep(error.retryAfterMs ?? options.backoffMs * attempt, options.signal)
    }
  }
}

function defaultSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(done, ms)
    const abort = () => {
      clearTimeout(timer)
      reject(signal?.reason)
    }
    function done() {
      signal?.removeEventListener('abort', abort)
      resolve()
    }
    signal?.addEventListener('abort', abort, { once: true })
  })
}
