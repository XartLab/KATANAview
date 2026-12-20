// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../../i18n/i18n'
import { isMessage } from '@katanaview/market/wire/message'
import { translateText } from '../../i18n/translate-message'
import type { ServiceEndpoint } from './local-service'

// 出网代理的设置怎么跟本机服务说（#1609）。全局一个设置，跟随系统 / 不用代理 / 自定义；代理的用户名和密码只经 PUT 写一次，
// 之后谁也读不回来（GET 只有「存没存」）；前端不存它们：不进偏好、不进日志、不进 URL。接口形状是服务那边定的
// （packages/service/src/network/admin.ts 的注释；服务的包不进前端依赖图，响应的形状在这里自己校验）：
//   GET  /network/proxy        {mode, custom, credentials, vault, persistent, effective}
//   PUT  /network/proxy        {mode, type, host, port, auth}；auth 不给是保留原来的，null 清掉，{username, password} 换掉
//   POST /network/proxy/test   请求体同 PUT（没有 mode 就试现在的）→ 200 {ok: true, latencyMs} 或 {ok: false, error, message}

export type ProxyMode = 'system' | 'none' | 'custom'
export type ProxyKind = 'http' | 'socks5'
export type CustomProxy = { type: ProxyKind; host: string; port: number }

export type EffectiveProxy =
  | { source: 'direct' }
  | { source: 'invalid' }
  | { source: 'custom' | 'system' | 'environment'; scheme: string; host: string; port: number | null }

export type ProxyState = {
  mode: ProxyMode
  custom: CustomProxy | null
  /** 代理的用户名和密码存过没有（内容不给）。 */
  credentials: 'none' | 'saved' | 'unreadable'
  /** 保险箱用不了时写不了用户名和密码；reason 已翻成界面语言。 */
  vault: { state: 'ready' } | { state: 'unavailable'; reason: string }
  /** 设置会不会落盘；不会（本机服务没有数据目录）就是只在这次运行里有效。 */
  persistent: boolean
  effective: EffectiveProxy
}

/** 界面交的一次修改：auth 不给是保留原来的凭据，null 清掉，对象换掉。 */
export type ProxyChange = {
  mode: ProxyMode
  custom?: CustomProxy
  auth?: { username: string; password: string } | null
}

export type ProxyFailure = { ok: false; error: string; message: string }
export type ProxyTestResult = { ok: true; latencyMs: number } | ProxyFailure

export type NetworkProxyClient = {
  get(): Promise<({ ok: true } & { state: ProxyState }) | ProxyFailure>
  save(change: ProxyChange): Promise<({ ok: true } & { state: ProxyState }) | ProxyFailure>
  /** 不存，只试；change 不给就试现在的设置。 */
  test(change?: ProxyChange): Promise<ProxyTestResult>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 服务给的一段话：消息描述符翻成界面语言，字符串原样；别的形状没有。 */
const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : isMessage(value) ? translateText(value) : undefined

function parseCustom(value: unknown): CustomProxy | null | undefined {
  if (value === null) return null
  if (!isRecord(value)) return undefined
  const { type, host, port } = value
  if ((type !== 'http' && type !== 'socks5') || typeof host !== 'string' || typeof port !== 'number') return undefined
  return { type, host, port }
}

function parseEffective(value: unknown): EffectiveProxy | null {
  if (!isRecord(value)) return null
  if (value.source === 'direct') return { source: 'direct' }
  if (value.source === 'invalid') return { source: 'invalid' }
  const { source, scheme, host, port } = value
  if (
    (source !== 'custom' && source !== 'system' && source !== 'environment') ||
    typeof scheme !== 'string' ||
    typeof host !== 'string' ||
    (port !== null && typeof port !== 'number')
  )
    return null
  return { source, scheme, host, port }
}

/** 服务的回答形状自己校验；形状不对返回 null。 */
export function parseProxyState(json: unknown): ProxyState | null {
  if (!isRecord(json)) return null
  const { mode, credentials, vault, persistent } = json
  const custom = parseCustom(json.custom)
  const effective = parseEffective(json.effective)
  if (mode !== 'system' && mode !== 'none' && mode !== 'custom') return null
  if (credentials !== 'none' && credentials !== 'saved' && credentials !== 'unreadable') return null
  if (custom === undefined || effective === null || typeof persistent !== 'boolean' || !isRecord(vault)) return null
  const reason = text(vault.reason)
  const health: ProxyState['vault'] | null =
    vault.state === 'ready'
      ? { state: 'ready' }
      : vault.state === 'unavailable' && reason !== undefined
        ? { state: 'unavailable', reason }
        : null
  return health ? { mode, custom, credentials, vault: health, persistent, effective } : null
}

/** 请求体：custom 展开成 type / host / port 三个字段（服务的约定）。 */
function body(change: ProxyChange) {
  return {
    mode: change.mode,
    ...(change.custom ? { type: change.custom.type, host: change.custom.host, port: change.custom.port } : {}),
    ...(change.auth === undefined ? {} : { auth: change.auth }),
  }
}

export function createNetworkProxyClient(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): NetworkProxyClient {
  async function call(
    method: 'GET' | 'PUT' | 'POST',
    path: string,
    payload?: unknown,
  ): Promise<{ status: number; json: unknown } | ProxyFailure> {
    try {
      const reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(payload === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
        cache: 'no-store',
      })
      let json: unknown = null
      try {
        json = await reply.json()
      } catch {
        // 不是 JSON：按状态码处理
      }
      return { status: reply.status, json }
    } catch {
      return { ok: false, error: 'network', message: t`连不上本机服务` }
    }
  }

  // 服务的错误回答是 { error, message }，message 只讲哪一项不对，不含填的内容。
  const failure = (status: number, json: unknown): ProxyFailure => ({
    ok: false,
    error: isRecord(json) && typeof json.error === 'string' ? json.error : status === 401 ? 'unauthorized' : 'other',
    message: (isRecord(json) ? text(json.message) : undefined) ?? t`本机服务回了 ${status}`,
  })

  const stateOf = (reply: { status: number; json: unknown } | ProxyFailure) => {
    if ('ok' in reply) return reply
    const state = reply.status === 200 ? parseProxyState(reply.json) : null
    return state ? ({ ok: true, state } as const) : failure(reply.status, reply.json)
  }

  return {
    async get() {
      return stateOf(await call('GET', '/network/proxy'))
    },
    async save(change) {
      return stateOf(await call('PUT', '/network/proxy', body(change)))
    },
    async test(change) {
      const reply = await call('POST', '/network/proxy/test', change ? body(change) : {})
      if ('ok' in reply) return reply
      const { json } = reply
      if (reply.status !== 200 || !isRecord(json)) return failure(reply.status, json)
      if (json.ok === true && typeof json.latencyMs === 'number') return { ok: true, latencyMs: json.latencyMs }
      return failure(reply.status, { error: json.error, message: json.message })
    },
  }
}
