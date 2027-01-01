// SPDX-License-Identifier: AGPL-3.0-only
// 币安要签名的请求（#3579）：HMAC-SHA256 签整个查询串，Key 放在 X-MBX-APIKEY 头里。
// 出处：现货 https://github.com/binance/binance-spot-api-docs （rest-api.md「SIGNED」、web-socket-api.md、errors.md，2026-12-30 读）；
// U 本位合约 https://developers.binance.com/docs/derivatives/usds-margined-futures/general-info （正文读自 rusty-trading/crypto-exchange-docs 的镜像，
// 2025-05 的版本；条件单搬到 algoOrder 以后的接口照 npm binance 3.9.0（MIT）的类型定义）。
// 不用那个 SDK：它拿不到 listenKey 时不报错也不重试，回话的「拒了」和「不知道」也分不开，而下单靠的就是这个区别。
import type { ExchangeEnv } from '../../account-manager.ts'
import { createRateMeter } from '../../rate-rules.ts'
import { BINANCE_RULES, sapiPoolOf, weightOf, type BinanceRoute } from '../rules.ts'
import { createHmac } from 'node:crypto'
import { ExchangeError, type FailureCategory, type FailureField } from '../../exchange-error.ts'
import type { TradeOutcome } from '../../direct.ts'
import type { Limiter } from '../../limiter.ts'

export type BinanceCredentials = { apiKey: string; apiSecret: string }
export type Params = Record<string, string | number | boolean | undefined>
type CallOf<R> = R extends `${infer M} ${infer P}` ? [method: M, path: P, params?: Params] : never
/** 只能请求规则表里有的接口。 */
type Call = CallOf<BinanceRoute>

export type PrivateRest = {
  /** 失败抛 ExchangeError。 */
  call<T>(...call: Call): Promise<T>
  /**
   * 下单、撤单、改单用：不抛，分清「拒了」和「不知道成没成」。不排队：排着的单过一会儿才发出去，价格和仓位都不是那时候的了。
   * 我们自己记的权重只用到上限的八成，下单撤单的权重是 0 到 4，用的是留出来的那两成。
   */
  trade<T>(...call: Call): Promise<TradeOutcome<T>>
}

export const TIMEOUT_MS = 10_000
export const signOf = (payload: string, secret: string) => createHmac('sha256', secret).update(payload).digest('hex')

const CATEGORY: Readonly<Record<string, { category: FailureCategory; field?: FailureField }>> = {
  '-1002': { category: 'rejected' },
  '-1021': { category: 'clock_skew' },
  '-1022': { category: 'rejected', field: 'apiSecret' },
  '-2008': { category: 'rejected', field: 'apiKey' },
  '-2014': { category: 'rejected', field: 'apiKey' },
  // 密钥无效、IP 不在白名单、权限不够共用这一个码，原话里三样都写着
  '-2015': { category: 'rejected' },
}

/** 交易所自己说「不知道执行了没有」的几个码，和 5xx 一样不能当成拒绝。 */
const UNSURE = new Set(['-1000', '-1001', '-1006', '-1007'])

/** 带错误码的失败；unsure 是没法断定请求执行了没有。 */
export class BinancePrivateError extends ExchangeError {
  readonly unsure: boolean
  constructor(
    category: FailureCategory,
    code: string,
    message: string,
    unsure: boolean,
    extra: { raw?: string; field?: FailureField } = {},
  ) {
    super(category, code, message, extra)
    this.unsure = unsure
  }
}

export const redact = (text: string, { apiKey, apiSecret }: BinanceCredentials) =>
  [apiKey, apiSecret].reduce((left, secret) => (secret.length >= 4 ? left.split(secret).join('***') : left), text)

/** 币安回的 {code, msg} 换成失败。 */
export function failureOf(status: number, body: unknown, credentials: BinanceCredentials): BinancePrivateError {
  const { code, msg } = (typeof body === 'object' && body !== null ? body : {}) as { code?: unknown; msg?: unknown }
  const id = typeof code === 'number' || typeof code === 'string' ? String(code) : `http:${status}`
  // 换单失败时顶层只说「没成」，真正的原因在 data 里
  const { data } = (body ?? {}) as { data?: Record<string, { msg?: unknown } | null> }
  const inner = [data?.cancelResponse?.msg, data?.newOrderResponse?.msg].filter((item) => typeof item === 'string')
  const text = [msg, ...inner].filter((item) => typeof item === 'string' && item !== '').join(' ')
  const raw = redact(text || `HTTP ${status}`, credentials)
  const known = CATEGORY[id]
  const unsure = status >= 500 || status === 408 || UNSURE.has(id)
  return new BinancePrivateError(known?.category ?? (unsure ? 'network' : 'other'), id, raw, unsure, {
    raw,
    ...(known?.field ? { field: known.field } : {}),
  })
}

export function createPrivateRest(options: {
  base: string
  credentials: BinanceCredentials
  /** 同一个 IP 的权重大家一起花：几个账户共用一份。 */
  limiter: Limiter
  /** /sapi 独立的 IP 与 UID 限频器：不与现货 /api 权重池互相干扰或互暂停。 */
  sapiLimiters?: { ip: Limiter; uid: Limiter }
  env: ExchangeEnv
  /** 币安说超限、按规则表却还没到（../rules.ts 跟真规则对不上）。 */
  onRateMismatch?: (route: string) => void
  fetch?: typeof fetch
  now?: () => number
}): PrivateRest {
  const { base, credentials, limiter, sapiLimiters } = options
  const fetcher = options.fetch ?? fetch
  const now = options.now ?? Date.now
  const orders = createRateMeter(BINANCE_RULES[options.env])

  function targetOf(route: BinanceRoute): { bucket: Limiter; weight: number; sapi: boolean } {
    const sapi = sapiPoolOf(route)
    if (sapi && sapiLimiters)
      return { bucket: sapi.pool === 'sapiUid' ? sapiLimiters.uid : sapiLimiters.ip, weight: sapi.weight, sapi: true }
    return { bucket: limiter, weight: weightOf(route), sapi: sapi !== null }
  }

  /** 被币安限频、停着的时候一个都不发，也不排着：马上说没发。 */
  function open(bucket: Limiter) {
    const left = bucket.state().pausedUntil - now()
    if (left <= 0) return
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 会写进委托备注，是存档文字，不随界面语言变
    const raw = `被币安限频了，没有发出去，${Math.ceil(left / 1000)} 秒后再试`
    throw new BinancePrivateError('other', 'paused', raw, false, { raw })
  }
  async function call<T>(...[method, path, params = {}]: Call): Promise<T> {
    const route = `${method} ${path}` as BinanceRoute
    const target = targetOf(route)
    open(target.bucket)
    await target.bucket.acquire(target.weight)
    return send(route, params, target)
  }
  async function send<T>(
    route: BinanceRoute,
    params: Params,
    target: { bucket: Limiter; weight: number; sapi: boolean },
  ): Promise<T> {
    const [method, path] = route.split(' ')
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(params)) if (value !== undefined) query.set(key, String(value))
    query.set('timestamp', String(now()))
    const payload = query.toString()
    // 下单次数只记账、不排队
    const booked = target.bucket.state()
    const room = orders.spend(route, { user: '' }, true).ok
    let response: Response
    let text: string
    try {
      response = await fetcher(`${base}${path}?${payload}&signature=${signOf(payload, credentials.apiSecret)}`, {
        method,
        headers: { accept: 'application/json', 'X-MBX-APIKEY': credentials.apiKey },
        // 跳转会把密钥头带到别处去
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
      text = await response.text()
    } catch (error) {
      const cause = error instanceof Error ? ((error.cause as Error | undefined)?.message ?? error.message) : 'fetch'
      const raw = redact(cause, credentials)
      throw new BinancePrivateError('network', 'network', raw, true, { raw })
    }
    const used = Number(response.headers.get('x-mbx-used-weight-1m'))
    if (!target.sapi && used > 0) target.bucket.observe(used)
    if (response.status === 429 || response.status === 418) {
      // 我们记的还没用完、交易所却说超了：表跟真规则对不上
      if (room && booked.used < booked.capacity) options.onRateMismatch?.(route)
      const seconds = Number(response.headers.get('retry-after'))
      target.bucket.pause(now() + (seconds > 0 ? seconds * 1000 : 60_000))
    }
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      body = undefined
    }
    // 有的失败回的是 200 加负的 code
    const code = Number((body as { code?: unknown } | undefined)?.code)
    if (!response.ok || code < 0) throw failureOf(response.status, body, credentials)
    if (body === undefined) {
      const raw = `HTTP ${response.status}`
      throw new BinancePrivateError('network', 'format', raw, true, { raw })
    }
    return body as T
  }

  return {
    call,
    async trade<T>(...[method, path, params = {}]: Call): Promise<TradeOutcome<T>> {
      const route = `${method} ${path}` as BinanceRoute
      const target = targetOf(route)
      try {
        open(target.bucket)
        target.bucket.observe(target.bucket.state().used + target.weight)
        return { kind: 'ok', data: await send<T>(route, params, target) }
      } catch (error) {
        if (!(error instanceof BinancePrivateError)) return { kind: 'unknown', message: 'unexpected' }
        const message = error.raw ?? error.message
        return error.unsure ? { kind: 'unknown', message } : { kind: 'rejected', code: error.code, message }
      }
    },
  }
}
