// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../i18n/i18n'
import { isMessage } from '@katanaview/market/wire'
import { translateText } from '../i18n/translate-message'
import { needsSecrets, type Connection, type SecretField } from './connection'
import type { ServiceEndpoint } from './local-service'

// 连接的密钥怎么交给本机服务（#1455 实现决定 4，#1457）：每个连接一个保险箱（名字见 vaultNameOf），
// Key / Secret / Passphrase 只经 PUT 写一次，之后谁也读不回来（GET 只有元数据，连末四位也没有）。
// 前端不存密钥：不进偏好、不进日志、不进 URL；这里的函数只在调用时把它们放进请求体。
// 线上的接口形状是 #1456 定的（packages/service/src/credential-admin.ts 的注释，服务的包不进前端依赖图，响应的形状在这里自己校验）：
//   PUT /connections/<id>        {provider, env, apiKey, apiSecret, passphrase} → 服务先验一次，没过什么也不存：422 {error, message}
//   POST /connections/validate   同上，只验不存 → {ok: true, permissions, warnings} 或 {ok: false, error, message}
//   POST   /connections/<id>/connect | /disconnect   连上 / 断开账户通道（#1484），不动密钥
//   DELETE /connections/<id>     删密钥
//   GET    /connections          全部连接：保险箱状态加每个连接的元数据与现状（没有任何密钥片段）
// 保险箱的名字服务按 conn-<id> 起，前端不传名字，传连接 id。

export const VAULT_ERRORS = [
  'invalid',
  'rejected',
  'permission',
  'clock_skew',
  'ip_not_allowed',
  'env_mismatch',
  'vault_unavailable',
  'network',
  'unauthorized',
  'other',
] as const
export type VaultErrorClass = (typeof VAULT_ERRORS)[number]

export type SecretInput = Readonly<Record<SecretField, string>>

/** 出错指向的输入（服务按交易所的错误码映射，#1650）：三个密钥框、环境、网络（IP 白名单、地区）。 */
export const FAILURE_FIELDS = ['apiKey', 'apiSecret', 'passphrase', 'env', 'network'] as const
export type FailureField = (typeof FAILURE_FIELDS)[number]

export type VaultFailure = {
  ok: false
  error: VaultErrorClass
  message: string
  /** 交易所的错误码（OKX 的 50105 这类）；服务没认出来或不是交易所拒的就没有。 */
  code?: string
  field?: FailureField
  /** 交易所的原话（脱敏过），界面认不出这个码时折叠着给人看。 */
  detail?: string
}
export type VaultResult<T> = ({ ok: true } & T) | VaultFailure

export type VaultWarnings = { warnings: string[] }

/** 服务报的一个连接的现状（GET /connections 的一行）；没有密钥的任何片段。 */
export type ServerConnection = {
  id: string
  /** 存过但读不出来是 'unreadable'。 */
  stored: 'ok' | 'unreadable'
  /** 账户通道是不是接在这一个上；没接的 link 是 idle。 */
  active: boolean
  /** 服务有没有把它连上（界面点了「连接」告诉服务的；服务重启就清零，界面按偏好重新告诉）。 */
  connected: boolean
  /** 连上了但账户通道在别的连接手里时，占着的那个连接 id（一次只接一个，先连先得）。 */
  heldBy?: string
  link: string
  reason?: string
  /** 这个连接对应的交易所账户 uid（服务验过密钥或连上账户通道时读到；重启后还没验过也没连过的没有）：界面据它把台账账户对回连接名（#1670）。 */
  uid?: string
  /** 带交易或提现权限这类要提醒的话。 */
  warnings: string[]
}

export type VaultState = { state: 'ready' } | { state: 'unavailable'; reason: string }
export type ConnectionRows = { vault: VaultState; rows: ServerConnection[] }

export type ConnectionVault = {
  /** 全部连接的现状（含保险箱用不用得了）。 */
  list(): Promise<VaultResult<ConnectionRows>>
  /** 只验不存。 */
  validate(
    connection: Connection,
    secrets: SecretInput,
  ): Promise<VaultResult<VaultWarnings & { permissions: string[] }>>
  /** 存：服务先验，验不过不存。 */
  save(connection: Connection, secrets: SecretInput): Promise<VaultResult<VaultWarnings>>
  /** 连上 / 断开账户通道（#1484）：不动保险箱里的密钥。 */
  connect(connection: Pick<Connection, 'id'>): Promise<VaultResult<object>>
  disconnect(connection: Pick<Connection, 'id'>): Promise<VaultResult<object>>
  /** 删这个连接的密钥（没存过也算成功）。 */
  remove(connection: Pick<Connection, 'id'>): Promise<VaultResult<object>>
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const STATUS_CLASS: Record<number, VaultErrorClass> = {
  400: 'invalid',
  401: 'unauthorized',
  403: 'unauthorized',
  409: 'vault_unavailable',
  413: 'invalid',
  415: 'invalid',
  422: 'rejected',
}

/** 服务给的一段话：交易所的原话是字符串，服务自己写的说明是消息描述符（Message），翻成界面语言；别的形状没有。 */
const text = (value: unknown): string | undefined =>
  typeof value === 'string' ? value : isMessage(value) ? translateText(value) : undefined

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((item) => text(item) ?? []) : [])

const asClass = (value: unknown, fallback: VaultErrorClass): VaultErrorClass =>
  typeof value === 'string' && (VAULT_ERRORS as readonly string[]).includes(value)
    ? (value as VaultErrorClass)
    : fallback

const CONNECTIONS = '/connections'

function parseRow(value: unknown): ServerConnection | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.link !== 'string') return null
  if (value.stored !== 'ok' && value.stored !== 'unreadable') return null
  const reason = text(value.reason)
  return {
    id: value.id,
    stored: value.stored,
    active: value.active === true,
    connected: value.connected === true,
    ...(typeof value.heldBy === 'string' ? { heldBy: value.heldBy } : {}),
    ...(typeof value.uid === 'string' && value.uid !== '' ? { uid: value.uid } : {}),
    link: value.link,
    ...(reason === undefined ? {} : { reason }),
    warnings: strings(value.warnings),
  }
}

/** 服务的回答形状自己校验（服务的包不进前端的依赖图）；形状不对返回 null。 */
export function parseRows(json: unknown): ConnectionRows | null {
  if (!isRecord(json) || !isRecord(json.vault) || !Array.isArray(json.connections)) return null
  const { vault } = json
  const unavailable = text(vault.reason)
  const state: VaultState | null =
    vault.state === 'ready'
      ? { state: 'ready' }
      : vault.state === 'unavailable' && unavailable !== undefined
        ? { state: 'unavailable', reason: unavailable }
        : null
  if (!state) return null
  const rows = json.connections.map(parseRow)
  return rows.every((row) => row !== null) ? { vault: state, rows } : null
}

export function createConnectionVault(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): ConnectionVault {
  async function call(
    method: 'GET' | 'PUT' | 'POST' | 'DELETE',
    path: string,
    body?: unknown,
  ): Promise<{ status: number; json: unknown } | VaultFailure> {
    try {
      const reply = await fetchImpl(`${endpoint.url}${path}`, {
        method,
        headers: {
          Authorization: `Bearer ${endpoint.token}`,
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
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
  const failure = (status: number, json: unknown): VaultFailure => {
    const body = isRecord(json) ? json : {}
    const field = FAILURE_FIELDS.find((item) => item === body.field)
    return {
      ok: false,
      error: asClass(body.error, STATUS_CLASS[status] ?? 'other'),
      message: text(body.message) ?? t`本机服务回了 ${status}`,
      ...(typeof body.code === 'string' ? { code: body.code } : {}),
      ...(field ? { field } : {}),
      ...(typeof body.detail === 'string' ? { detail: body.detail } : {}),
    }
  }

  const payload = (connection: Connection, secrets: SecretInput) => ({
    provider: connection.provider,
    env: connection.env,
    ...secrets,
  })

  return {
    async list() {
      const reply = await call('GET', CONNECTIONS)
      if ('ok' in reply) return reply
      const parsed = reply.status === 200 ? parseRows(reply.json) : null
      return parsed ? { ok: true, ...parsed } : failure(reply.status, reply.json)
    },
    async validate(connection, secrets) {
      const reply = await call('POST', '/connections/validate', payload(connection, secrets))
      if ('ok' in reply) return reply
      const { json } = reply
      if (reply.status !== 200 || !isRecord(json)) return failure(reply.status, json)
      if (json.ok === true)
        return { ok: true, permissions: strings(json.permissions), warnings: strings(json.warnings) }
      return failure(reply.status, json)
    },
    async save(connection, secrets) {
      const reply = await call('PUT', `/connections/${encodeURIComponent(connection.id)}`, payload(connection, secrets))
      if ('ok' in reply) return reply
      if (reply.status !== 200 || !isRecord(reply.json)) return failure(reply.status, reply.json)
      return { ok: true, warnings: strings(reply.json.warnings) }
    },
    async connect(connection) {
      const reply = await call('POST', `/connections/${encodeURIComponent(connection.id)}/connect`)
      if ('ok' in reply) return reply
      return reply.status === 200 ? { ok: true } : failure(reply.status, reply.json)
    },
    async disconnect(connection) {
      const reply = await call('POST', `/connections/${encodeURIComponent(connection.id)}/disconnect`)
      if ('ok' in reply) return reply
      return reply.status === 200 ? { ok: true } : failure(reply.status, reply.json)
    },
    async remove(connection) {
      const reply = await call('DELETE', `/connections/${encodeURIComponent(connection.id)}`)
      if ('ok' in reply) return reply
      return reply.status === 200 ? { ok: true } : failure(reply.status, reply.json)
    },
  }
}

export type SaveOutcome = ({ ok: true; connection: Connection } & VaultWarnings) | VaultFailure

/**
 * 「保存」一个新连接：要 key 的先交给服务验并存（验不过不存，错误原样回给表单），再返回可以放进偏好的连接对象（默认是断开的，on 为假）。
 * 免 key 的连接没有密钥可存，不碰服务。onVerifying 在请求发出到回来之间为真（行上写「正在验证」）。
 */
export async function saveConnection(
  vault: ConnectionVault,
  connection: Connection,
  secrets: SecretInput,
  onVerifying: (verifying: boolean) => void = () => {},
): Promise<SaveOutcome> {
  const saved: Connection = { ...connection, on: false, manual: false }
  if (!needsSecrets(connection.provider)) return { ok: true, connection: saved, warnings: [] }
  onVerifying(true)
  try {
    const result = await vault.save(connection, secrets)
    return result.ok ? { ok: true, connection: saved, warnings: result.warnings } : result
  } finally {
    onVerifying(false)
  }
}

/** 删除一个连接：先删保险箱里的密钥，成功了才返回 true（密钥没删掉就不删连接，免得密钥留在服务里却没人管）。免 key 的直接成功。 */
export async function deleteConnection(vault: ConnectionVault, connection: Connection): Promise<VaultResult<object>> {
  if (!needsSecrets(connection.provider)) return { ok: true }
  return vault.remove(connection)
}
