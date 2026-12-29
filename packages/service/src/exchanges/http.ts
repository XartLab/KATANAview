// SPDX-License-Identifier: AGPL-3.0-only
// 一家 HTTP 上游（A 股的腾讯、东方财富、通达信……，以后的自定义数据源 #450）的请求口：每家单独排队限频、单独熔断（#462「稳定性」）。
// - 限频：两次请求之间至少 gapMs，再加 0 到 jitterMs 的随机抖动；串行发（前一个回来才发下一个），不并发。
// - 熔断：连续 failLimit 次失败就停 coolMs，这段时间的请求直接失败、带上最后一次的原因（界面上显示原因，不拿样本冒充）；冷却过后放一个试探，成功就恢复。
// - 403 不重试：上游的风控拒绝，接着发只会被封得更久（#447 调研笔记第 2 节）。熔断照样计数。
// - 后台请求（priority.ts 的 runInBackground 里发的，仓库回补、A 股每日存档）让前台先走：发哪一个到两次请求的间隔等满、真正发出前才定，
//   这时排着前台的就发前台的，后台的等下一个间隔（先进先出只在同一档里算）。所以先排进来的一串后台请求挡不住后来的前台请求。
//   翻页这种「拿到上一页立刻发下一页」的前台调用也不会被插在两页中间：下一页在间隔里就排进来了
//   （早先后台的趁两页之间插进来，2026-11-11 实测：存档补录时板块行情从 86 秒拖到 150 秒）。
// 这些都是公开网页接口，不是官方 API，随时会变；格式不对一律当失败报原因（UpstreamError），不猜。

// - 限频的算术是 rate-meter.ts 的令牌桶（容量 1、每分钟补 60000 / gapMs 个，等价于原来的「至少隔 gapMs」，#3002 没改放行行为）；
//   请求口同时记下排队、发出、被限、冷却，rate() 出只读快照，「数据」面板的「限速排队」读它（经 GET /data-status/rate）。

import { isBackground } from '../priority.ts'
import {
  consume,
  drain,
  fullBucket,
  inWindow,
  readyAt,
  rpmOfGapMs,
  snapshotOf,
  type CoolCause,
  type MeterState,
  type RateSnapshot,
} from './rate-meter.ts'

/** 失败是哪一种（数据集取不到时原样变成线上的原因码，#441）：超时、格式变了、别的。 */

export type UpstreamFailure = 'timeout' | 'format_changed' | 'error'

export class UpstreamError extends Error {
  readonly failure: UpstreamFailure
  constructor(message: string, failure: UpstreamFailure = 'error') {
    super(message)
    this.name = 'UpstreamError'
    this.failure = failure
  }
}

export type ProviderOptions = {
  /** 给人看的名字（拼进错误原因）。 */
  name: string
  gapMs: number
  /** 对外说的每分钟几次（按配置接的源给配置里的 rpm）；不给由 gapMs 推出（同「重新检测」的 rpmOfGap）。只用来显示，放行按 gapMs。 */
  rpm?: number
  jitterMs?: number
  failLimit?: number
  coolMs?: number
  timeoutMs?: number
  headers?: Record<string, string>
  fetch?: typeof fetch
  now?: () => number
  random?: () => number
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>
  /** 熔断原因里「暂停到几点」按哪个时区写：名字拼进括号、固定偏移（不处理夏令时）。不给是 UTC。 */
  zone?: ProviderZone
}

/** 原因文字里的时刻用的时区：A 股用北京时间（UTC+8，没有夏令时），用户看的就是这个钟（#1801）。 */
export type ProviderZone = { name: string; offsetMs: number }

export type ProviderHealth = { state: 'ok' | 'cooling'; failures: number; reason: string | null; until: number }

export type RequestInit = {
  signal?: AbortSignal
  headers?: Record<string, string>
  /** 不写是 GET；POST 时 body 是正文（自定义数据源，#450）。 */
  method?: 'GET' | 'POST'
  body?: string
}

export type Provider = {
  /**
   * 取一个地址，用 parse 解析原文（字节）。状态码不是 2xx、超时、熔断中、parse 抛错（格式不认得）都抛 UpstreamError，都算一次失败；
   * parse 里认出的「这一天没有数据」这类正常结果由调用方自己返回，不要抛。
   */
  request<T>(url: string, parse: (body: Uint8Array) => T, init?: RequestInit): Promise<T>
  /** 同 request，但 404 是正常结果（「这一天的文件还没有」）：返回 null，不算失败。 */
  optional<T>(url: string, parse: (body: Uint8Array) => T, init?: RequestInit): Promise<T | null>
  health(): ProviderHealth
  /** 限频器的只读快照（#3002）：排队、预计等待、冷却与原因、最近一分钟发出与被限。 */
  rate(): RateSnapshot
}

/** 原文按 UTF-8 解 JSON。 */
export const decodeJson = (body: Uint8Array): unknown => JSON.parse(new TextDecoder().decode(body))
/** 原文按 GBK 解成文本（腾讯行情、通达信名称）。 */
export const decodeGbk = (body: Uint8Array): string => new TextDecoder('gbk').decode(body)

/**
 * 网络层失败的原因写成中文（原因会显示在界面上）。Node 的 fetch（undici）只抛「fetch failed」，真原因在 cause 的错误码里：
 * 照 undici 与 Node 的错误码（2026-11-12 对东方财富 push2 从境外出口实测到 UND_ERR_CONNECT_TIMEOUT、UND_ERR_SOCKET），认不出的写错误码。
 */
export function networkReason(error: unknown): string {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error
  const code = cause && typeof cause === 'object' && 'code' in cause ? String((cause as { code: unknown }).code) : ''
  /* oxlint-disable katana-i18n/no-cjk-literal -- 错误原文拼进失败原因（同这个文件别处），不进界面的翻译 */
  const known: Record<string, string> = {
    UND_ERR_CONNECT_TIMEOUT: '建立连接超时',
    UND_ERR_HEADERS_TIMEOUT: '等响应头超时',
    UND_ERR_BODY_TIMEOUT: '读正文超时',
    UND_ERR_SOCKET: '对方断开了连接',
    ECONNRESET: '连接被对方重置',
    ECONNREFUSED: '对方拒绝连接',
    ETIMEDOUT: '连接超时',
    ENOTFOUND: '域名解析失败',
    EAI_AGAIN: '域名解析暂时失败',
    ENETUNREACH: '网络不通',
    EHOSTUNREACH: '主机不可达',
    // 自定义数据源的 url 指向链路本地或云主机元数据地址（custom/url-guard.ts 拦下的）
    KATANA_BLOCKED_TARGET: '目标是链路本地或云主机元数据地址，不连',
  }
  if (known[code]) return known[code]
  if (/^(ERR_TLS|CERT_|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED)/.test(code)) return `TLS 握手失败：${code}`
  if (code) return `网络错误 ${code}`
  if (error instanceof Error && error.name === 'TimeoutError') return '超时'
  return '网络错误'
  /* oxlint-enable katana-i18n/no-cjk-literal */
}

const abortable = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(done, ms)
    function done() {
      signal?.removeEventListener('abort', stop)
      resolve()
    }
    function stop() {
      clearTimeout(timer)
      reject(signal!.reason)
    }
    signal?.addEventListener('abort', stop, { once: true })
  })

export function createProvider(options: ProviderOptions): Provider {
  const now = options.now ?? Date.now
  const random = options.random ?? Math.random
  const sleep = options.sleep ?? abortable
  const fetcher = options.fetch ?? fetch
  const failLimit = options.failLimit ?? 3
  const coolMs = options.coolMs ?? 60_000
  const timeoutMs = options.timeoutMs ?? 15_000
  let failures = 0
  let reason: string | null = null
  let cause: CoolCause = 'upstream'
  let until = 0
  // 计数（rate-meter.ts）：桶起始是满的（同原来的「上一次是 -Infinity」）；sent、limited、rejected 只留最近一分钟。
  const meter: Omit<{ -readonly [K in keyof MeterState]: MeterState[K] }, 'waiting' | 'cooling'> = {
    bucket: fullBucket(1, options.gapMs > 0 ? 60_000 / options.gapMs : Infinity, now()),
    rpm: options.rpm ?? rpmOfGapMs(options.gapMs),
    jitterMs: options.jitterMs ?? 0,
    inflight: 0,
    releaseAt: null,
    sent: [],
    limited: [],
    rejected: [],
  }
  /** 排队中的请求（按对象认，同一毫秒进来的几个不会删错），先进先出。 */
  type Ticket = { at: number }
  let waiting: readonly Ticket[] = []
  const note = (key: 'sent' | 'limited' | 'rejected') => {
    const at = now()
    meter[key] = [...inWindow(meter[key], at), at]
  }

  const fail = (text: string, failure: UpstreamFailure = 'error', why: CoolCause = 'upstream'): never => {
    failures += 1
    reason = text
    cause = why
    if (failures >= failLimit) until = now() + coolMs
    throw new UpstreamError(`${options.name}：${text}`, failure)
  }

  /** 发出去或放弃时出队；已经出过队的再出一次不动别的。 */
  const leave = (ticket: Ticket) => {
    waiting = waiting.filter((item) => item !== ticket)
  }

  async function send(
    url: string,
    init: RequestInit,
    allowMissing: boolean,
    entered: Ticket,
  ): Promise<Uint8Array | null> {
    // 排队时已经被取消的：轮到它也不发，不记被拒、不记被限（出队在 queued 里的取消监听做了）。
    init.signal?.throwIfAborted()
    if (until > now()) {
      leave(entered)
      note('rejected')
      const zone = options.zone ?? { name: 'UTC', offsetMs: 0 }
      const clock = new Date(until + zone.offsetMs).toISOString().slice(11, 19)
      throw new UpstreamError(`${options.name}连续 ${failures} 次失败，暂停到 ${clock}（${zone.name}）：${reason}`)
    }
    leave(entered)
    meter.bucket = consume(meter.bucket, now()).bucket
    meter.inflight += 1
    note('sent')
    try {
      return await transfer(url, init, allowMissing)
    } finally {
      meter.inflight -= 1
      meter.bucket = drain(meter.bucket, now())
    }
  }

  async function transfer(url: string, init: RequestInit, allowMissing: boolean): Promise<Uint8Array | null> {
    const timeout = AbortSignal.timeout(timeoutMs)
    const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout
    let response: Response
    try {
      response = await fetcher(url, {
        method: init.method ?? 'GET',
        headers: { ...options.headers, ...init.headers },
        ...(init.body === undefined ? {} : { body: init.body }),
        signal,
      })
    } catch (error) {
      if (init.signal?.aborted) throw error
      return timeout.aborted
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          fail('请求超时', 'timeout', 'timeout')
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          fail(`连不上（${networkReason(error)}）`, 'error', 'network')
    }
    if (response.status === 404 && allowMissing) return null
    // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
    if (response.status === 403) return fail('上游拒绝（403），可能被风控，不重试', 'error', 'refused')
    if (!response.ok)
      // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
      return fail(`上游回了 ${response.status}`, 'error', response.status === 429 ? 'rate_limited' : 'upstream')
    // 正文也要在超时里读完：响应头回来了、正文读到一半停住（2026-11-12 实测东方财富 push2his 从境外出口会这样），
    // 读正文抛的是浏览器原文「The operation was aborted due to timeout」，不能原样漏到界面上。
    try {
      return new Uint8Array(await response.arrayBuffer())
    } catch (error) {
      if (init.signal?.aborted) throw error
      return timeout.aborted
        ? // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          fail('请求超时（正文没读完）', 'timeout', 'timeout')
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          fail(`正文没读完（${networkReason(error)}）`, 'error', 'network')
    }
  }

  /** 排着还没发的请求。发哪一个到真正发出前才定：前台的先、后台的后，同一档先进先出。 */
  type Job = { background: boolean; signal: AbortSignal | null | undefined; go: () => Promise<void> }
  let pending: Job[] = []
  let draining = false
  /** 下一次可以发的时刻（抖动只抽一次）；发过一次就清掉。 */
  let release: number | null = null
  /** 正在等间隔时叫醒它：排着的有取消的。 */
  let interrupt: (() => void) | null = null

  /** 等到下一次可以发的时刻；中途被叫醒返回 false。 */
  async function pause(): Promise<boolean> {
    if (release === null) {
      // 同原来的 last + gapMs + 抖动：桶在上一个请求回来时清空（send 的 finally），readyAt 就是那一刻加一个 gapMs。
      release = readyAt(meter.bucket) + random() * (options.jitterMs ?? 0)
      if (release > now()) note('limited')
    }
    const wait = release - now()
    if (wait <= 0) return true
    meter.releaseAt = release
    const stop = new AbortController()
    interrupt = () => stop.abort()
    await sleep(wait, stop.signal).catch(() => {})
    meter.releaseAt = null
    interrupt = null
    return !stop.signal.aborted
  }

  /** 一个接一个发：前一个回来了才发下一个。 */
  async function drainPending() {
    const cancelled = (job: Job) => job.signal?.aborted === true
    while (pending.length > 0) {
      // 冷却中的到了 send 里当场拒，已经取消的不发：这两种不用等间隔
      const ready = until > now() || pending.every(cancelled) || (await pause())
      // 取消了的当场了结（send 开头就抛取消的原因），不占间隔
      for (const job of pending.filter(cancelled)) void job.go()
      pending = pending.filter((job) => !cancelled(job))
      if (!ready) continue
      // 到这一刻才定发哪一个
      const first = pending.findIndex((job) => !job.background)
      const [job] = pending.splice(Math.max(0, first), 1)
      if (!job) break
      release = null
      await job.go()
    }
    release = null
    draining = false
  }

  function queued(url: string, init: RequestInit, allowMissing: boolean) {
    const background = isBackground()
    const entered: Ticket = { at: now() }
    waiting = [...waiting, entered]
    return new Promise<Uint8Array | null>((resolve, reject) => {
      // 还没轮到时被取消：立刻出队（不然排队数与预计等待一直算着它，#3003 评审），正在等间隔的话停下重新看。
      // 请求结束（发出、失败、取消）就把监听摘掉。
      const onAbort = () => {
        leave(entered)
        interrupt?.()
      }
      init.signal?.addEventListener('abort', onAbort, { once: true })
      const go = () =>
        send(url, init, allowMissing, entered)
          .then(resolve, reject)
          .finally(() => {
            leave(entered)
            init.signal?.removeEventListener('abort', onAbort)
          })
      pending.push({ background, signal: init.signal, go })
      if (!draining) {
        draining = true
        // 晚一步开始：同一拍里排进来的几个一起比先后
        void Promise.resolve().then(drainPending)
      }
    })
  }

  async function parsed<T>(url: string, parse: (body: Uint8Array) => T, init: RequestInit, allowMissing: boolean) {
    const body = await queued(url, init, allowMissing)
    let value: T | null = null
    try {
      if (body) value = parse(body)
    } catch (error) {
      return error instanceof UpstreamError
        ? fail(error.message, error.failure)
        : // oxlint-disable-next-line katana-i18n/no-cjk-literal -- 同上
          fail('返回的不是认得的格式，接口可能变了', 'format_changed')
    }
    failures = 0
    reason = null
    until = 0
    return value
  }

  return {
    request: async (url, parse, init = {}) => (await parsed(url, parse, init, false))!,
    optional: (url, parse, init = {}) => parsed(url, parse, init, true),
    health: () => ({ state: until > now() ? 'cooling' : 'ok', failures, reason, until }),
    rate: () =>
      snapshotOf(
        {
          ...meter,
          waiting: waiting.map((ticket) => ticket.at),
          cooling: until > now() && reason !== null ? { until, cause, reason, failures } : null,
        },
        now(),
      ),
  }
}

/** 上游回的东西形状不对：报原因，参与熔断由调用方的 provider 记（这里只造错误）。 */
export const malformed = (what: string): UpstreamError =>
  new UpstreamError(`${what}的格式不对，接口可能变了`, 'format_changed')
