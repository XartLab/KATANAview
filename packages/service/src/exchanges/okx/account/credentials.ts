// SPDX-License-Identifier: AGPL-3.0-only
import type { SecretVault } from '../../../secrets/vault.ts'

// OKX 模拟盘密钥（#405）：校验、存取、脱敏。密钥只在服务里：从界面经配置接口（HTTP PUT，见 server.ts）进来，加密存进保险箱，
// 之后只在内存里交给 REST / WebSocket 客户端；不进 WebSocket 帧、不进日志、不回给界面（连末四位也不回）。

export type OkxCredentials = { apiKey: string; apiSecret: string; passphrase: string }

/** 保险箱里的名字。 */
export const OKX_VAULT_NAME = 'okx-demo'

/** 密钥各段的长度上限：OKX 的 apiKey 是 36 字符、secret 32 字节十六进制、passphrase 8–32 字符（待核对），留足余量防乱填。 */
const MAX_LENGTH = 256
const PRINTABLE = /^[\x21-\x7e]+$/
const PASSPHRASE = /^[\x20-\x7e]+$/

export type ParsedCredentials = { ok: true; credentials: OkxCredentials } | { ok: false; error: string }

/** 校验界面交来的内容。错误说明只讲哪一项不对，绝不带进任何一段内容。 */
export function parseCredentials(body: unknown): ParsedCredentials {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return { ok: false, error: '请求体不对' }
  const record = body as Record<string, unknown>
  const unknown = Object.keys(record).filter((key) => !['apiKey', 'apiSecret', 'passphrase'].includes(key))
  if (unknown.length > 0) return { ok: false, error: `多了不认识的字段（${unknown.length} 个）` }
  const read = (key: string, label: string, pattern: RegExp): string | { error: string } => {
    const value = record[key]
    if (typeof value !== 'string') return { error: `${label}没填` }
    const trimmed = value.trim()
    if (trimmed === '') return { error: `${label}没填` }
    if (trimmed.length > MAX_LENGTH) return { error: `${label}太长了` }
    if (!pattern.test(trimmed)) return { error: `${label}里有不该有的字符（只能是可见的 ASCII）` }
    return trimmed
  }
  const apiKey = read('apiKey', 'API Key', PRINTABLE)
  if (typeof apiKey !== 'string') return { ok: false, error: apiKey.error }
  const apiSecret = read('apiSecret', 'Secret Key', PRINTABLE)
  if (typeof apiSecret !== 'string') return { ok: false, error: apiSecret.error }
  const passphrase = read('passphrase', '口令（Passphrase）', PASSPHRASE)
  if (typeof passphrase !== 'string') return { ok: false, error: passphrase.error }
  return { ok: true, credentials: { apiKey, apiSecret, passphrase } }
}

export type StoredCredentials =
  | { state: 'none' }
  | { state: 'ok'; credentials: OkxCredentials }
  /** 存过，但读不出来（主密钥换了、文件坏了）或保险箱用不了。 */
  | { state: 'unreadable'; message: string }
  | { state: 'unavailable'; message: string }

export type CredentialStore = {
  load(): StoredCredentials
  /** 保险箱不可用时抛 VaultError。 */
  save(credentials: OkxCredentials): void
  remove(): void
}

export function createCredentialStore(vault: SecretVault): CredentialStore {
  return {
    load() {
      const read = vault.read(OKX_VAULT_NAME)
      if (!read.ok) {
        if (read.reason === 'missing') return { state: 'none' }
        return { state: read.reason, message: read.message }
      }
      const parsed = parseCredentials(read.value)
      return parsed.ok
        ? { state: 'ok', credentials: parsed.credentials }
        : { state: 'unreadable', message: '已保存的密钥格式不对，需要重新填写' }
    },
    save: (credentials) => vault.write(OKX_VAULT_NAME, credentials),
    remove: () => vault.remove(OKX_VAULT_NAME),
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
