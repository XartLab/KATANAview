// SPDX-License-Identifier: AGPL-3.0-only
// OKX 模拟盘账户（只读，#405）在界面一侧的东西：三盏状态灯怎么从数据源的能力声明算出来、填 / 查 / 删密钥的 HTTP 调用、账户数据的订阅。
// 不碰 React 与 DOM。密钥只经 saveOkxCredentials 的一次 PUT 交给本机服务（Authorization 头里是服务的 token），
// 不存任何地方（不进 localStorage、不进日志、不进 URL）；服务回的状态里也没有密钥。服务的包不进前端的依赖图，响应的形状在这里自己校验。

import {
  applyAccountEvent,
  emptyAccountState,
  type AccountFeed,
  type AccountState,
  type Capability,
  type CapabilityId,
  type SourceInfo,
} from '@katanaview/market/wire'
import type { ServiceEndpoint } from './local-service'
import type { ServiceSources } from './service-sources'

export const OKX_SERVICE_SOURCE = 'service:okx'
/**
 * 现在只有一个模拟盘连接，用固定的连接 id；本机服务的保险箱名是 conn-demo-main（#1456）。
 * 连接列表与多连接的界面（#1458）接上之后，这个固定 id 就不要了。
 */
const CONNECTION_ID = 'demo-main'
const CONNECTIONS_PATH = '/connections'

// ---- 三盏灯 ----

/** 同 ui/Led 的状态（这一层不引界面的组件，状态名对齐）。 */
export type LightState = 'off' | 'on' | 'ok' | 'warn' | 'danger'

export type Light = {
  /** 行 / 灯的名字：行情、账户、能否下单。 */
  name: string
  led: LightState
  /** 一个短语：状态灯的读屏文字也是它。 */
  text: string
  /** 一句说明（原因、范围）。 */
  detail: string
}

export type OkxLights = { market: Light; account: Light; trading: Light }

const MARKET_ABILITIES: readonly CapabilityId[] = ['bars', 'quotes']

/** 第一个不可用的能力的原因。 */
function firstMissing(info: SourceInfo, ids: readonly CapabilityId[]): Capability | null {
  for (const id of ids) {
    const capability = info.capabilities[id]
    if (!capability?.ok) return capability ?? { ok: false }
  }
  return null
}

const reasonText = (capability: Capability, fallback: string) => capability.reason?.text ?? fallback

/**
 * 三盏灯各说各的（行情、账户、能否下单），互不牵连：账户没配置不影响行情灯，读到认不得的持仓模式只影响「能否下单」（净持仓和双向持仓都支持，不算问题）。
 * service：本机服务连上了没有（没连上三盏都是灰的，说本机服务没连）。info：服务报的 OKX 数据源，没有是 null。
 */
export function describeOkxLights(info: SourceInfo | null, service: { up: boolean; reason: string }): OkxLights {
  const off = (name: string, detail: string): Light => ({ name, led: 'off', text: '未连接', detail })
  if (!service.up) {
    return {
      market: off('行情', service.reason),
      account: off('账户', service.reason),
      trading: off('能否下单', service.reason),
    }
  }
  if (!info) {
    const detail = '本机服务没有装 OKX 数据源'
    return { market: off('行情', detail), account: off('账户', detail), trading: off('能否下单', detail) }
  }

  const missingMarket = firstMissing(info, MARKET_ABILITIES)
  const market: Light = !missingMarket
    ? { name: '行情', led: 'ok', text: '已连接', detail: `${info.scope}，公开行情不需要密钥` }
    : missingMarket.reason?.code === 'disconnected'
      ? { name: '行情', led: 'warn', text: '断开，正在重连', detail: reasonText(missingMarket, 'OKX 行情连接断开') }
      : { name: '行情', led: 'danger', text: '不可用', detail: reasonText(missingMarket, '服务没有说原因') }

  const accountCapability = info.capabilities.account ?? { ok: false }
  const account: Light = accountCapability.ok
    ? { name: '账户', led: 'ok', text: '已连接', detail: 'OKX 模拟盘，只读：余额、持仓、委托、成交' }
    : {
        name: '账户',
        led:
          accountCapability.reason?.code === 'disconnected'
            ? 'warn'
            : accountCapability.reason?.code === 'error'
              ? 'danger'
              : 'off',
        text:
          accountCapability.reason?.code === 'not_configured'
            ? '未配置'
            : accountCapability.reason?.code === 'disconnected'
              ? '断开，正在重连'
              : accountCapability.reason?.code === 'error'
                ? '出错'
                : '不可用',
        detail: reasonText(accountCapability, '服务没有说原因'),
      }

  const tradingCapability = info.capabilities.trading ?? { ok: false }
  const trading: Light = tradingCapability.ok
    ? { name: '能否下单', led: 'ok', text: '可以下单', detail: '下单经执行网关与全局交易锁' }
    : {
        name: '能否下单',
        // 账户本身是好的、但出了别的问题（error，例如认不得的持仓模式）或账户断了（disconnected）：黄灯，原因写明；其余（没配置、本来就只读）是灰灯。
        led:
          tradingCapability.reason?.code === 'error' || tradingCapability.reason?.code === 'disconnected'
            ? 'warn'
            : 'off',
        text: '不能下单',
        detail: reasonText(tradingCapability, '服务没有说原因'),
      }
  return { market, account, trading }
}

// ---- 填 / 查 / 删密钥（HTTP） ----

export type CredentialStatus = {
  vault: { state: 'ready' } | { state: 'unavailable'; reason: string }
  /** 保险箱里有没有一份密钥。 */
  configured: boolean
  link: string
  reason?: string
  config: {
    uid: string
    levelName: string
    positionMode: string
    positionModeName: string
    permissions: string[]
    demo: boolean
  } | null
}

export type OkxCredentialsInput = { apiKey: string; apiSecret: string; passphrase: string }

export type CredentialFailure = {
  ok: false
  /** invalid 格式不对；rejected OKX 拒绝了这把密钥（没有保存）；vault_unavailable 保险箱用不了；unauthorized 服务不认界面的 token；network 连不上服务。 */
  error: 'invalid' | 'rejected' | 'vault_unavailable' | 'unauthorized' | 'network' | 'other'
  message: string
}
export type CredentialResult = { ok: true; status: CredentialStatus } | CredentialFailure

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export function parseCredentialStatus(body: unknown): CredentialStatus | null {
  if (!isRecord(body) || !isRecord(body.vault)) return null
  const { vault, configured, link, reason, config } = body
  if (typeof configured !== 'boolean' || typeof link !== 'string') return null
  const parsedVault: CredentialStatus['vault'] | null =
    vault.state === 'ready'
      ? { state: 'ready' }
      : vault.state === 'unavailable' && typeof vault.reason === 'string'
        ? { state: 'unavailable', reason: vault.reason }
        : null
  if (!parsedVault) return null
  let parsedConfig: CredentialStatus['config'] = null
  if (isRecord(config)) {
    if (
      typeof config.uid !== 'string' ||
      typeof config.levelName !== 'string' ||
      typeof config.positionMode !== 'string' ||
      typeof config.positionModeName !== 'string' ||
      !Array.isArray(config.permissions) ||
      !config.permissions.every((item) => typeof item === 'string')
    )
      return null
    parsedConfig = {
      uid: config.uid,
      levelName: config.levelName,
      positionMode: config.positionMode,
      positionModeName: config.positionModeName,
      permissions: config.permissions as string[],
      demo: config.demo === true,
    }
  }
  return {
    vault: parsedVault,
    configured,
    link,
    ...(typeof reason === 'string' ? { reason } : {}),
    config: parsedConfig,
  }
}

/** 服务回的错误类：被拒的细分（权限、时间、IP、环境）在这一版界面里都当「被拒」，原因在 message 里。 */
const SERVICE_ERRORS: Record<string, CredentialFailure['error']> = {
  invalid: 'invalid',
  rejected: 'rejected',
  permission: 'rejected',
  clock_skew: 'rejected',
  ip_not_allowed: 'rejected',
  env_mismatch: 'rejected',
  vault_unavailable: 'vault_unavailable',
  network: 'rejected',
}

const FAILURES: Record<number, CredentialFailure['error']> = {
  400: 'invalid',
  413: 'invalid',
  415: 'invalid',
  401: 'unauthorized',
  403: 'unauthorized',
  409: 'vault_unavailable',
  422: 'rejected',
}

const NOT_CONFIGURED = '还没填 OKX 模拟盘密钥'

/** 服务回的一个连接 → 这一版界面用的状态；vault 由调用方给（列表和删除的回答带着，保存成功说明保险箱是好的）。 */
function toStatus(vault: CredentialStatus['vault'], row: unknown): CredentialStatus | null {
  if (row === undefined)
    return { vault, configured: false, link: 'not_configured', reason: NOT_CONFIGURED, config: null }
  if (!isRecord(row) || typeof row.link !== 'string') return null
  const parsed = parseCredentialStatus({
    vault,
    configured: true,
    link: row.link,
    reason: row.reason,
    config: row.config,
  })
  return parsed
}

function parseVault(value: unknown): CredentialStatus['vault'] | null {
  if (!isRecord(value)) return null
  if (value.state === 'ready') return { state: 'ready' }
  return value.state === 'unavailable' && typeof value.reason === 'string'
    ? { state: 'unavailable', reason: value.reason }
    : null
}

export type OkxCredentialsClient = {
  status(): Promise<CredentialResult>
  /** 交出密钥：服务验一次（OKX 拒绝就不存）、加密存盘、连接。成功的回答是新的状态。 */
  save(credentials: OkxCredentialsInput): Promise<CredentialResult>
  clear(): Promise<CredentialResult>
}

export function okxCredentialsClient(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): OkxCredentialsClient {
  async function call(
    method: 'GET' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ ok: true; json: unknown } | CredentialFailure> {
    let reply: Response
    try {
      reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        cache: 'no-store',
      })
    } catch {
      return { ok: false, error: 'network', message: '连不上本机服务' }
    }
    let json: unknown = null
    try {
      json = await reply.json()
    } catch {
      // 不是 JSON：下面按状态码处理
    }
    if (reply.ok) return { ok: true, json }
    // 服务的错误回答是 { error, message }，message 只讲哪一项不对，不含填的内容。
    const message = isRecord(json) && typeof json.message === 'string' ? json.message : `本机服务回了 ${reply.status}`
    const named = isRecord(json) && typeof json.error === 'string' ? SERVICE_ERRORS[json.error] : undefined
    return { ok: false, error: named ?? FAILURES[reply.status] ?? 'other', message }
  }
  const shape: CredentialResult = { ok: false, error: 'other', message: '本机服务的回答形状不对' }
  /** 列表（GET /connections、DELETE 的回答）里挑出这一个连接。 */
  const fromList = (json: unknown): CredentialResult => {
    if (!isRecord(json) || !Array.isArray(json.connections)) return shape
    const vault = parseVault(json.vault)
    if (!vault) return shape
    const status = toStatus(
      vault,
      json.connections.find((item) => isRecord(item) && item.id === CONNECTION_ID),
    )
    return status ? { ok: true, status } : shape
  }
  return {
    async status() {
      const reply = await call('GET', CONNECTIONS_PATH)
      return reply.ok ? fromList(reply.json) : reply
    },
    async save(credentials) {
      const reply = await call('PUT', `${CONNECTIONS_PATH}/${CONNECTION_ID}`, {
        provider: 'okx',
        env: 'demo',
        ...credentials,
      })
      if (!reply.ok) return reply
      const row = isRecord(reply.json) ? reply.json.connection : undefined
      const status = row === undefined ? null : toStatus({ state: 'ready' }, row)
      return status ? { ok: true, status } : shape
    },
    async clear() {
      const reply = await call('DELETE', `${CONNECTIONS_PATH}/${CONNECTION_ID}`)
      return reply.ok ? fromList(reply.json) : reply
    },
  }
}

// ---- 账户数据的订阅 ----

export type OkxAccountView = {
  /** 收到第一个快照之前是 null。 */
  state: AccountState | null
  /** 账户通道现在连着、数据是新的。 */
  live: boolean
  /** 不 live 时的原因。 */
  message?: string
}

export type OkxAccountStore = {
  get(): OkxAccountView
  /** 第一个订阅者进来时开始订阅服务的账户通道，最后一个走了就停。 */
  subscribe(listener: () => void): () => void
}

const EMPTY: OkxAccountView = { state: null, live: false }

/**
 * 跟着数据源清单走：账户能力可用（ok）才订阅通道；不可用（没配置、被拒、断线）就退订并清掉数据——断线后不留着旧数据装作是新的；
 * 恢复后清单变了，重新订阅、拿新的快照。
 */
export function createOkxAccountStore(
  sources: Pick<ServiceSources, 'subscribe' | 'account'>,
  id: string = OKX_SERVICE_SOURCE,
): OkxAccountStore {
  let view: OkxAccountView = EMPTY
  const listeners = new Set<() => void>()
  let feed: AccountFeed | null = null
  let stopFeed: (() => void) | null = null
  let stopSources: (() => void) | null = null

  const publish = (next: OkxAccountView) => {
    view = next
    for (const listener of listeners) listener()
  }

  const attach = () => {
    const next = sources.account(id)
    if (next === feed) return
    stopFeed?.()
    stopFeed = null
    feed = next
    if (!next) {
      if (view !== EMPTY) publish(EMPTY)
      return
    }
    // 先换成「正在连」的空视图，再订阅：订阅回调里的状态以它为底。
    publish({ state: null, live: false })
    stopFeed = next.subscribe(
      (event) => {
        publish({ ...view, state: applyAccountEvent(view.state ?? emptyAccountState(), event) })
      },
      (live, message) => {
        publish({ state: view.state, live, ...(message === undefined ? {} : { message }) })
      },
    )
  }

  return {
    get: () => view,
    subscribe(listener) {
      listeners.add(listener)
      if (listeners.size === 1) {
        stopSources = sources.subscribe(attach)
        attach()
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) {
          stopSources?.()
          stopSources = null
          stopFeed?.()
          stopFeed = null
          feed = null
          view = EMPTY
        }
      }
    },
  }
}
