// SPDX-License-Identifier: AGPL-3.0-only
import { t } from '@lingui/core/macro'
import '../i18n/i18n'
import { needsSecrets, type Connection, type SecretField } from './connection'
import type { ServiceEndpoint } from './local-service'

// 连接的密钥怎么交给本机服务（#1455 实现决定 4，#1457）：每个连接一个保险箱（名字见 vaultNameOf），
// Key / Secret / Passphrase 只经 PUT 写一次，之后谁也读不回来（GET 只有元数据，连末四位也没有）。
// 前端不存密钥：不进偏好、不进日志、不进 URL；这里的函数只在调用时把它们放进请求体。
// 线上的接口形状是 #1456 定的（packages/service/src/credential-admin.ts 的注释，服务的包不进前端依赖图，响应的形状在这里自己校验）：
//   PUT /connections/<id>        {provider, env, apiKey, apiSecret, passphrase} → 服务先验一次，没过什么也不存：422 {error, message}
//   POST /connections/validate   同上，只验不存 → {ok: true, permissions, warnings} 或 {ok: false, error, message}
//   DELETE /connections/<id>     删密钥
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

export type VaultFailure = { ok: false; error: VaultErrorClass; message: string }
export type VaultResult<T> = ({ ok: true } & T) | VaultFailure

export type VaultWarnings = { warnings: string[] }

export type ConnectionVault = {
  /** 只验不存。 */
  validate(
    connection: Connection,
    secrets: SecretInput,
  ): Promise<VaultResult<VaultWarnings & { permissions: string[] }>>
  /** 存：服务先验，验不过不存。 */
  save(connection: Connection, secrets: SecretInput): Promise<VaultResult<VaultWarnings>>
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

const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []

const asClass = (value: unknown, fallback: VaultErrorClass): VaultErrorClass =>
  typeof value === 'string' && (VAULT_ERRORS as readonly string[]).includes(value)
    ? (value as VaultErrorClass)
    : fallback

export function createConnectionVault(
  endpoint: ServiceEndpoint,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): ConnectionVault {
  async function call(
    method: 'PUT' | 'POST' | 'DELETE',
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
  const failure = (status: number, json: unknown): VaultFailure => ({
    ok: false,
    error: asClass(isRecord(json) ? json.error : undefined, STATUS_CLASS[status] ?? 'other'),
    message: isRecord(json) && typeof json.message === 'string' ? json.message : t`本机服务回了 ${status}`,
  })

  const payload = (connection: Connection, secrets: SecretInput) => ({
    provider: connection.provider,
    env: connection.env,
    ...secrets,
  })

  return {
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
