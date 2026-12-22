// SPDX-License-Identifier: AGPL-3.0-only
// 前端到本机服务的连接（决策记录 0020）：找到服务的地址与 token、定时做健康检查、把「连上了 / 没连上」报给界面。
// 前端只经这个文件跟服务说话（服务的包不进前端的依赖图，.dependency-cruiser.cjs 的 frontend-not-service）：
// 响应的形状在这里自己校验，跟 packages/service/src/protocol.ts 靠 PROTOCOL_VERSION 对齐。
//
// 怎么找到服务（token 从不放进 URL）：
// - 桌面外壳里：预加载脚本暴露的 window.katanaDesktop.service()，外壳主进程把这一次启动的地址与 token 交过来；
// - 浏览器里向同源的 /__katana/service 要：开发时（pnpm dev）是开发服务器的插件交出独立起的服务写下的交接文件
//   （scripts/service-handoff-plugin.ts）；网页版里界面就是本机服务托管的，服务凭登录时种的会话 cookie 交出来
//   （packages/service/src/site.ts，决策记录 0035）；别处托管的页面上没有这条路径，状态是「未连接」，不画假数据（决策记录 0005）。
// 地址只认 http://127.0.0.1:<端口>：交接来的地址指到别处也不去连，免得 token 发给不该收的人。
// 不碰 React 与 DOM（除了 window 上的桥）；界面用 useLocalService（shell/LocalServiceStatus.tsx）。

import { textOf, type Text } from '../../i18n/text'
import { msg, t } from '@lingui/core/macro'
import { log } from '../../logging/log'

/** 跟 packages/service/src/protocol.ts 的 PROTOCOL_VERSION 对齐：服务的响应形状有不兼容改动时两边一起加一。 */
export const SERVICE_PROTOCOL = 6
const SERVICE_NAME = 'katana-service'
const HEALTH_PATH = '/health'
/** 同源交出服务地址与 token 的路径：开发服务器的插件（scripts/service-handoff-plugin.ts）与网页版的服务（packages/service/src/site.ts）。 */
export const ENDPOINT_PATH = '/__katana/service'

export type ServiceEndpoint = { url: string; token: string }

/** 同源要服务地址时回了 401：这个浏览器还没登记（见 LocalServiceState 的 unregistered）。 */
export class UnregisteredError extends Error {
  constructor() {
    super(t`这个浏览器还没登记：用本机服务启动时打开的链接（终端里也打印了）再开一次`)
    this.name = 'UnregisteredError'
  }
}

/** 桌面外壳的预加载脚本放在 window 上的桥（packages/desktop/src/preload.ts）。 */
export type DesktopBridge = {
  /** 本次启动的服务地址与 token；服务没在跑是 null。 */
  service(): Promise<ServiceEndpoint | null>
  /** 外壳重启了服务（地址和 token 都变了）：回调里重新找。返回取消订阅函数。 */
  onServiceChanged(listener: () => void): () => void
  /** 界面换了主题：系统标题栏跟着深浅走，窗口底色换成地面色（styles/appearance.ts 调；旧版外壳没有这个口子）。 */
  setAppearance?(value: { scheme: 'light' | 'dark'; background: string }): void
}

declare global {
  interface Window {
    katanaDesktop?: DesktopBridge
  }
}

export type LocalServiceState =
  /** 没有办法找到本机服务（浏览器里没起服务，或正式构建的浏览器）：空态，不是错误。 */
  | { status: 'absent' }
  | { status: 'checking' }
  /** latencyMs：最近一次健康检查从发出到收到的毫秒数（开屏页的延迟读数，#1350）。 */
  | { status: 'connected'; version: string; latencyMs: number }
  /**
   * 找到过或连上过、现在连不上。wasConnected：这个页面里连上过（服务是中途断的）。
   * unregistered：服务认得出这个浏览器没登记（同源要地址时回 401，网页版还没用登录链接换过会话 cookie）：
   * 不是故障，界面该告诉用户去开登录链接；靠这个标记认，不靠解析 message 的字。
   */
  | { status: 'disconnected'; message: Text; wasConnected: boolean; unregistered?: true }

const LOOPBACK = /^http:\/\/127\.0\.0\.1:\d{1,5}$/

/** 交接来的东西不合形状（地址不是回环地址、没有 token）就当没有：宁可连不上，不把 token 发到别处。 */
export function validateEndpoint(value: unknown): ServiceEndpoint | null {
  if (typeof value !== 'object' || value === null) return null
  const { url, token } = value as Record<string, unknown>
  if (typeof url !== 'string' || !LOOPBACK.test(url) || typeof token !== 'string' || token === '') return null
  return { url, token }
}

const bridge = (): DesktopBridge | undefined => (typeof window === 'undefined' ? undefined : window.katanaDesktop)

/** 有没有办法找到服务：外壳里有桥，浏览器里问同源的 /__katana/service（没有这条路径就是「未连接」）。 */
const canDiscover = (): boolean => typeof window !== 'undefined'

export async function discoverEndpoint(fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
  const desktop = bridge()
  if (desktop) return validateEndpoint(await desktop.service())
  const reply = await fetchImpl(ENDPOINT_PATH, { cache: 'no-store' })
  // 别处托管的页面（静态托管、vp preview）：没有这条路径，或者单页回退回了 index.html。
  if (reply.status === 404 || !(reply.headers.get('content-type') ?? '').includes('application/json')) return null
  if (reply.status === 401) throw new UnregisteredError()
  if (!reply.ok) throw new Error(`没有拿到本机服务的地址（${reply.status}）`)
  return validateEndpoint(await reply.json())
}

export type Health = { ok: true; version: string } | { ok: false; message: Text }

/** GET /health，token 走 Authorization 头。网络错误、状态码不对、形状不对、协议版本不符，都是 { ok: false } 带原因。 */
export async function checkHealth(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
  signal?: AbortSignal,
): Promise<Health> {
  let reply: Response
  try {
    reply = await fetchImpl(`${endpoint.url}${HEALTH_PATH}`, {
      headers: { Authorization: `Bearer ${endpoint.token}` },
      cache: 'no-store',
      signal,
    })
  } catch {
    // 服务没在听、或者来源 / 地址被拒（浏览器不让页面读被拒的跨源响应）：页面里分不出来。
    return { ok: false, message: msg`连不上本机服务` }
  }
  if (reply.status === 401) return { ok: false, message: msg`本机服务重启过，界面手里的凭据已失效` }
  if (reply.status === 403) return { ok: false, message: msg`本机服务拒绝了这个页面的来源或地址` }
  if (!reply.ok) return { ok: false, message: msg`本机服务回了 ${reply.status}` }
  let body: unknown
  try {
    body = await reply.json()
  } catch {
    return { ok: false, message: msg`本机服务的回答不是 JSON` }
  }
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
  if (record.ok !== true || record.service !== SERVICE_NAME || typeof record.version !== 'string')
    return { ok: false, message: msg`这不是 KATANA 本机服务` }
  if (record.protocol !== SERVICE_PROTOCOL)
    return {
      ok: false,
      message: msg`本机服务和界面的版本对不上（服务 ${String(record.protocol)}，界面 ${SERVICE_PROTOCOL}）：请把两边更新到同一个版本`,
    }
  return { ok: true, version: record.version }
}

export type LocalServiceMonitor = {
  get(): LocalServiceState
  /** 最近一次健康检查通过的服务地址与 token；连上之前、断开以后是 null（行情的 WebSocket 链路拿它换票据）。 */
  endpoint(): ServiceEndpoint | null
  /** 订阅状态变化；第一个订阅者进来时开始定时检查，最后一个走了就停。 */
  subscribe(listener: () => void): () => void
  /** 马上重新找一遍、检查一遍（外壳重启了服务时用）。 */
  refresh(): void
}

export type MonitorOptions = {
  discover?: () => Promise<ServiceEndpoint | null>
  /** 有没有办法找到服务；没有就不开定时器，状态固定是 absent。 */
  available?: () => boolean
  fetchImpl?: typeof fetch
  intervalMs?: number
  timeoutMs?: number
  /** 外壳通知「服务换了」的订阅；返回取消函数。 */
  watch?: (listener: () => void) => () => void
  /** 量延迟用的时钟（毫秒），测试注入；默认 performance.now。 */
  now?: () => number
}

export function createLocalServiceMonitor(options: MonitorOptions = {}): LocalServiceMonitor {
  const discover = options.discover ?? discoverEndpoint
  const available = options.available ?? canDiscover
  const intervalMs = options.intervalMs ?? 3000
  const timeoutMs = options.timeoutMs ?? 2000
  const watch = options.watch ?? ((listener) => bridge()?.onServiceChanged(listener) ?? (() => {}))
  const now = options.now ?? (() => performance.now())

  const listeners = new Set<() => void>()
  let state: LocalServiceState = { status: 'checking' }
  let endpoint: ServiceEndpoint | null = null
  let healthy: ServiceEndpoint | null = null
  let wasConnected = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let running = false
  // 每次启停加一：停了以后回来的旧检查结果不再生效。
  let generation = 0
  let stopWatching: (() => void) | undefined
  let inFlight: AbortController | undefined

  const publish = (next: LocalServiceState) => {
    const before = state.status
    state = next
    for (const listener of listeners) listener()
    // 日志只记状态变化，不记每次检查；token 不进日志。
    if (before === next.status) return
    if (next.status === 'connected') log.info('connections.service', `已连接本机服务（版本 ${next.version}）`)
    else if (next.status === 'disconnected') log.warn('connections.service', textOf(next.message))
  }

  const fail = (message: Text, unregistered = false) =>
    publish({ status: 'disconnected', message, wasConnected, ...(unregistered ? { unregistered: true as const } : {}) })

  const tick = async () => {
    const mine = generation
    const controller = new AbortController()
    inFlight = controller
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
      endpoint ??= await discover()
      if (mine !== generation) return
      if (!endpoint) {
        healthy = null
        if (wasConnected) fail(msg`本机服务已退出`)
        else publish({ status: 'absent' })
        return
      }
      const started = now()
      const health = await checkHealth(endpoint, options.fetchImpl, controller.signal)
      const latencyMs = now() - started
      if (mine !== generation) return
      if (health.ok) {
        wasConnected = true
        healthy = endpoint
        publish({ status: 'connected', version: health.version, latencyMs })
      } else {
        // 连不上：地址与 token 可能已经变了（服务重启），下一轮重新找。
        endpoint = null
        healthy = null
        fail(health.message)
      }
    } catch (error) {
      if (mine !== generation) return
      endpoint = null
      healthy = null
      fail(error instanceof Error ? error.message : msg`找本机服务时出错`, error instanceof UnregisteredError)
    } finally {
      clearTimeout(timeout)
    }
  }

  const loop = async () => {
    const mine = generation
    await tick()
    if (mine === generation && running) timer = setTimeout(() => void loop(), intervalMs)
  }

  const start = () => {
    running = true
    generation++
    if (!available()) {
      state = { status: 'absent' }
      return
    }
    stopWatching = watch(() => monitor.refresh())
    void loop()
  }

  const stop = () => {
    running = false
    generation++
    clearTimeout(timer)
    inFlight?.abort()
    stopWatching?.()
    stopWatching = undefined
    endpoint = null
    healthy = null
    wasConnected = false
    state = { status: 'checking' }
  }

  const monitor: LocalServiceMonitor = {
    get: () => state,
    endpoint: () => healthy,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) start()
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) stop()
      }
    },
    refresh() {
      if (!running) return
      clearTimeout(timer)
      inFlight?.abort()
      generation++
      endpoint = null
      void loop()
    },
  }
  return monitor
}

/** 应用里共用的那一个。 */
export const localService = createLocalServiceMonitor()

export type LocalServiceView = {
  led: 'off' | 'on' | 'ok' | 'warn' | 'danger'
  /** 一句话状态，也是状态灯的读屏文字。 */
  label: string
  detail: string
}

export function describeLocalService(state: LocalServiceState): LocalServiceView {
  switch (state.status) {
    case 'connected':
      return { led: 'ok', label: t`已连接本机服务`, detail: t`版本 ${state.version}` }
    case 'checking':
      return { led: 'on', label: t`正在连接本机服务`, detail: t`正在找本机服务…` }
    case 'absent':
      return {
        led: 'off',
        label: t`未连接本机服务`,
        detail: t`没有找到本机服务：请用桌面版打开 KATANA`,
      }
    case 'disconnected':
      return {
        led: state.wasConnected ? 'danger' : 'warn',
        label: state.wasConnected ? t`本机服务已断开` : t`连不上本机服务`,
        detail: textOf(state.message),
      }
  }
}
