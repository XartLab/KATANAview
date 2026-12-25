// SPDX-License-Identifier: AGPL-3.0-only
import type { Message, Text } from '@katanaview/market/wire/message'
import { MISSING, type SecretVault } from '../../../secrets/vault.ts'

// OKX 密钥（#405，#1456 起每个连接一个保险箱名）：校验、存取、脱敏。密钥只在服务里：从界面经配置接口（HTTP PUT，见 server.ts）进来，加密存进保险箱，
// 之后只在内存里交给 REST / WebSocket 客户端；不进 WebSocket 帧、不进日志、不回给界面（连末四位也不回）。

/** 请求体不是对象。 */
const BAD_BODY: Message = /*i18n*/ { id: 'service.credentials.badBody', message: '请求体不对' }

export type OkxCredentials = { apiKey: string; apiSecret: string; passphrase: string }

/** 密钥各段的长度上限：OKX 的 apiKey 是 36 字符、secret 32 字节十六进制、passphrase 8–32 字符（待核对），留足余量防乱填。 */
const MAX_LENGTH = 256
const PRINTABLE = /^[\x21-\x7e]+$/
const PASSPHRASE = /^[\x20-\x7e]+$/

export type ParsedCredentials = { ok: true; credentials: OkxCredentials } | { ok: false; error: Message }

/** 校验界面交来的内容。错误说明只讲哪一项不对，绝不带进任何一段内容。 */
export function parseCredentials(body: unknown): ParsedCredentials {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: BAD_BODY }
  const record = body as Record<string, unknown>
  const unknown = Object.keys(record).filter((key) => !['apiKey', 'apiSecret', 'passphrase'].includes(key))
  if (unknown.length > 0)
    return {
      ok: false,
      error: /*i18n*/ {
        id: 'service.credentials.unknownFields',
        message: '多了不认识的字段（{count} 个）',
        values: { count: unknown.length },
      },
    }
  const read = (key: string, label: Message | string, pattern: RegExp): string | { error: Message } => {
    const value = record[key]
    const missing = /*i18n*/ { id: 'service.credentials.missing', message: '{label}没填', values: { label } }
    if (typeof value !== 'string') return { error: missing }
    const trimmed = value.trim()
    if (trimmed === '') return { error: missing }
    if (trimmed.length > MAX_LENGTH)
      return { error: /*i18n*/ { id: 'service.credentials.tooLong', message: '{label}太长了', values: { label } } }
    if (!pattern.test(trimmed))
      return {
        error: /*i18n*/ {
          id: 'service.credentials.badChars',
          message: '{label}里有不该有的字符（只能是可见的 ASCII）',
          values: { label },
        },
      }
    return trimmed
  }
  const apiKey = read('apiKey', 'API Key', PRINTABLE)
  if (typeof apiKey !== 'string') return { ok: false, error: apiKey.error }
  const apiSecret = read('apiSecret', 'Secret Key', PRINTABLE)
  if (typeof apiSecret !== 'string') return { ok: false, error: apiSecret.error }
  const passphrase = read(
    'passphrase',
    /*i18n*/ { id: 'service.credentials.passphraseLabel', message: '口令（Passphrase）' },
    PASSPHRASE,
  )
  if (typeof passphrase !== 'string') return { ok: false, error: passphrase.error }
  return { ok: true, credentials: { apiKey, apiSecret, passphrase } }
}

/** 连接的环境：demo 模拟盘、live 实盘。同一把 key 不会既是模拟的又是实盘的，所以环境跟 key 存在一起。 */
export type ConnectionEnv = 'demo' | 'live'

/** 一个连接在保险箱里存的东西：提供方、环境、三段密钥。名字（给人看的）不在这里，它是界面存档里的事。 */
/** uid 不是密钥：保存时用这三段验账户读到的，起引擎时拿它核对账户。 */
export type ConnectionRecord = { provider: 'okx'; env: ConnectionEnv; credentials: OkxCredentials; uid?: string }

/**
 * 连接 id：界面造的，小写字母开头，小写字母、数字、短横线，最长 43（保险箱的名字是 conn-<id>，整个不超过保险箱的 48）。
 * 每个连接一个保险箱名，实盘 key 与模拟 key 因此不会落在同一个槽位里（#1455 实现决定 4、6）。
 */
export const CONNECTION_ID = /^[a-z][a-z0-9-]{0,42}$/
const VAULT_PREFIX = 'conn-'
export const vaultNameOf = (id: string) => `${VAULT_PREFIX}${id}`

export type ParsedRecord = { ok: true; record: ConnectionRecord } | { ok: false; error: Message }

/** 校验一个连接的请求体或保险箱里读出来的值：provider、env 加三段密钥。错误说明不带任何一段密钥的内容。 */
export function parseRecord(body: unknown): ParsedRecord {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: BAD_BODY }
  const { provider, env, ...secrets } = body as Record<string, unknown>
  if (provider !== 'okx')
    return {
      ok: false,
      error: /*i18n*/ { id: 'service.credentials.unknownProvider', message: '不认识的提供方（现在只有 okx）' },
    }
  if (env !== 'demo' && env !== 'live')
    return {
      ok: false,
      error: /*i18n*/ { id: 'service.credentials.badEnv', message: '环境要是 demo（模拟）或 live（实盘）' },
    }
  const parsed = parseCredentials(secrets)
  return parsed.ok ? { ok: true, record: { provider, env, credentials: parsed.credentials } } : parsed
}

/** 列表里的一行：只有元数据，没有密钥的任何片段。 */
export type StoredConnection =
  | { id: string; provider: 'okx'; env: ConnectionEnv; state: 'ok' }
  /** 存过，但读不出来（主密钥换了、文件坏了、格式不对）。provider 与 env 不可知。 */
  | { id: string; state: 'unreadable'; message: Text }

export type LoadedConnection =
  | { state: 'none' }
  | { state: 'ok'; record: ConnectionRecord }
  | { state: 'unreadable'; message: Text }
  | { state: 'unavailable'; message: Text }

export type ConnectionStore = {
  list(): StoredConnection[]
  load(id: string): LoadedConnection
  /** 保险箱不可用时抛 VaultError；id 不合规矩抛 VaultError。 */
  save(id: string, record: ConnectionRecord): void
  remove(id: string): void
}

export function createConnectionStore(vault: SecretVault): ConnectionStore {
  const load = (id: string): LoadedConnection => {
    const read = vault.read(vaultNameOf(id))
    if (!read.ok) {
      if (read.reason === 'missing') return { state: 'none' }
      return { state: read.reason, message: read.message }
    }
    // 存的是 { provider, env, credentials: {...} }，请求体是摊平的；读出来摊平了再过同一道校验。
    const stored = read.value as { provider?: unknown; env?: unknown; credentials?: unknown; uid?: unknown } | null
    const parsed = parseRecord({
      provider: stored?.provider,
      env: stored?.env,
      ...(typeof stored?.credentials === 'object' && stored.credentials !== null ? stored.credentials : {}),
    })
    const uid = typeof stored?.uid === 'string' && stored.uid !== '' ? stored.uid : undefined
    return parsed.ok
      ? { state: 'ok', record: { ...parsed.record, ...(uid === undefined ? {} : { uid }) } }
      : {
          state: 'unreadable',
          message: /*i18n*/ { id: 'service.credentials.badStored', message: '已保存的密钥格式不对，需要重新填写' },
        }
  }
  return {
    list: () =>
      vault
        .list()
        .filter((name) => name.startsWith(VAULT_PREFIX) && CONNECTION_ID.test(name.slice(VAULT_PREFIX.length)))
        .map((name): StoredConnection => {
          const id = name.slice(VAULT_PREFIX.length)
          const loaded = load(id)
          if (loaded.state === 'ok')
            return { id, provider: loaded.record.provider, env: loaded.record.env, state: 'ok' }
          return { id, state: 'unreadable', message: loaded.state === 'none' ? MISSING : loaded.message }
        }),
    load,
    save: (id, record) => vault.write(vaultNameOf(id), record),
    remove: (id) => vault.remove(vaultNameOf(id)),
  }
}

/** 把文字里出现的密钥各段换成 ***：任何要进日志、错误信息的文字，只要可能沾到第三方库吐出来的东西，都先过一遍。 */
export function redact(text: string, credentials: OkxCredentials | null): string {
  if (!credentials) return text
  let result = text
  for (const secret of [credentials.apiKey, credentials.apiSecret, credentials.passphrase])
    if (secret.length >= 4) result = result.split(secret).join('***')
  return result
}

/** 同 redact，对消息描述符：占位符的值里沾到的密钥换成 ***（模板是我们自己写的，不含密钥）。 */
export function redactMessage(message: Message, credentials: OkxCredentials | null): Message {
  if (!credentials || !message.values) return message
  const values = Object.fromEntries(
    Object.entries(message.values).map(([name, value]) => [
      name,
      typeof value === 'string' ? redact(value, credentials) : value,
    ]),
  )
  return { ...message, values }
}
