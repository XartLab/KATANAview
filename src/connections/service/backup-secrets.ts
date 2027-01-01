// SPDX-License-Identifier: AGPL-3.0-only
import { localService, type ServiceEndpoint } from './local-service'

// 备份里的密钥（#2925）：值只在本机服务里，页面只拿到口令信封（不透明的一段文本）与名字、状态。
// 接口形状见 packages/service/src/backup/route.ts 的文件头；服务的包不进前端依赖图，回答的形状在这里自己校验。
// 口令只放进请求体，不存、不写日志。

export type SecretState = 'new' | 'same' | 'changed'
/** offline：没连上服务；其余是服务回的错误码（bad_passphrase、passphrase_short、vault_unavailable……）。 */
export type SecretsResult<T> = { ok: true; value: T } | { ok: false; error: string }

type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const strings = (value: unknown): string[] | null =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : null
const STATES: readonly SecretState[] = ['new', 'same', 'changed']

export function createSecretsClient(
  endpoint: () => ServiceEndpoint | null = () => localService.endpoint(),
  fetchImpl: Fetch = (input, init) => fetch(input, init),
) {
  const post = async <T>(
    action: string,
    body: unknown,
    read: (data: Record<string, unknown>) => T | null,
    idempotencyKey?: string,
  ): Promise<SecretsResult<T>> => {
    const at = endpoint()
    if (!at) return { ok: false, error: 'offline' }
    let response: Response
    try {
      response = await fetchImpl(`${at.url}/backup/secrets/${action}`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${at.token}`,
          'Content-Type': 'application/json',
          ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
        },
        body: JSON.stringify(body),
      })
    } catch {
      return { ok: false, error: 'offline' }
    }
    const data: unknown = await response.json().catch(() => null)
    if (response.ok && isRecord(data)) {
      const value = read(data)
      if (value !== null) return { ok: true, value }
    }
    return {
      ok: false,
      error: isRecord(data) && typeof data.error === 'string' ? data.error : `http ${response.status}`,
    }
  }
  return {
    export: (passphrase: string) =>
      post('export', { passphrase }, (data) =>
        typeof data.file === 'string' &&
        typeof data.count === 'number' &&
        isRecord(data.envelope) &&
        typeof data.envelope.format === 'string' &&
        typeof data.envelope.version === 'number'
          ? {
              file: data.file,
              count: data.count,
              envelope: { format: data.envelope.format, version: data.envelope.version },
            }
          : null,
      ),
    /** 没给口令回 locked。 */
    inspect: (file: string, passphrase: string | null) =>
      post<{ locked: true } | { items: { name: string; state: SecretState }[] }>(
        'inspect',
        { file, ...(passphrase ? { passphrase } : {}) },
        (data) => {
          if (data.locked === true) return { locked: true }
          if (!Array.isArray(data.items)) return null
          const items = data.items.flatMap((item) =>
            isRecord(item) && typeof item.name === 'string' && STATES.includes(item.state as SecretState)
              ? [{ name: item.name, state: item.state as SecretState }]
              : [],
          )
          return { items }
        },
      ),
    apply: (file: string, passphrase: string, names: readonly string[]) =>
      post('apply', { file, passphrase, names }, (data) => {
        const failed = strings(data.failed)
        if (typeof data.batch !== 'string' || !Array.isArray(data.written) || !failed) return null
        const written = data.written.flatMap((item) =>
          isRecord(item) && typeof item.name === 'string' && (item.op === 'created' || item.op === 'replaced')
            ? [{ name: item.name, op: item.op as 'created' | 'replaced' }]
            : [],
        )
        return { batch: data.batch, written, failed }
      }),
    undo: (batch: string, idempotencyKey?: string) =>
      post(
        'undo',
        { batch },
        (data) => {
          const failed = strings(data.failed)
          return typeof data.restored === 'number' && failed ? { restored: data.restored, failed } : null
        },
        idempotencyKey,
      ),
  }
}

export type SecretsClient = ReturnType<typeof createSecretsClient>
export const secretsClient = createSecretsClient()
