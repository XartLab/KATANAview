// SPDX-License-Identifier: AGPL-3.0-only
// 备份里的密钥（#2925）：保险箱里的值只在本机服务里解开。导出时用人给的口令封进信封（envelope.ts），明文不出服务；
// 导入时要同一个口令，解开后识别只回名字与「新增 / 相同 / 不同」，不回值。别的类别（工作区、告警、数据源……）由页面经各自已有的接口读写。
// - 写之前把要动的名字原来的值存进保险箱自己（backup-undo-<批次>），不落明文；撤回按批次放回：新加的删掉，换掉的换回。
// - 名字以 backup- 开头的是撤回用的，不进备份，也不让包写。

import { randomBytes } from 'node:crypto'
import type { SecretVault } from '../secrets/vault.ts'
import {
  ENVELOPE_FORMAT,
  ENVELOPE_VERSION,
  EnvelopeError,
  MAX_PASSPHRASE,
  MIN_PASSPHRASE,
  openSecrets,
  sealSecrets,
  SCRYPT,
  type ScryptParams,
} from './envelope.ts'

const VAULT_NAME = /^[a-z][a-z0-9-]{0,47}$/
const INTERNAL_PREFIX = 'backup-'
const BATCH = /^[0-9a-f]{12}$/
const undoName = (batch: string) => `backup-undo-${batch}`
const doneName = (batch: string) => `backup-undone-${batch}`

export type SecretState = 'new' | 'same' | 'changed'
export type SecretsPreview = { items: { name: string; state: SecretState }[] } | { locked: true }
export type SecretsApplied = {
  batch: string
  written: { name: string; op: 'created' | 'replaced' }[]
  failed: string[]
}

type BackupErrorCode =
  | 'invalid'
  | 'bad_passphrase'
  | 'passphrase_required'
  | 'passphrase_short'
  | 'vault_unavailable'
  | 'no_undo'

export class BackupError extends Error {
  readonly code: BackupErrorCode
  readonly status: number
  constructor(code: BackupErrorCode, status = 400) {
    super(code)
    this.name = 'BackupError'
    this.code = code
    this.status = status
  }
}

export type SecretsBackup = {
  export(passphrase: string | undefined): Promise<{
    file: string
    count: number
    envelope: { format: string; version: number }
  }>
  inspect(file: string, passphrase: string | undefined): Promise<SecretsPreview>
  /** names：要写的那几个（人在预览里选的；同名不同的只有选了「换成导入的」才在里面）。 */
  apply(file: string, passphrase: string | undefined, names: readonly string[]): Promise<SecretsApplied>
  undo(batch: string): { restored: number; failed: string[] }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** 键排好序的 JSON：比两份值是否相同用。 */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (isRecord(value))
    return `{${Object.keys(value)
      .sort()
      .filter((key) => value[key] !== undefined)
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`)
      .join(',')}}`
  return JSON.stringify(value)
}

function checkPassphrase(passphrase: string | undefined): string {
  if (passphrase === undefined || passphrase === '') throw new BackupError('passphrase_required')
  if (passphrase.length < MIN_PASSPHRASE || passphrase.length > MAX_PASSPHRASE)
    throw new BackupError('passphrase_short')
  return passphrase
}

export function createSecretsBackup(options: {
  vault: SecretVault
  /** 测试里压小，正式用 SCRYPT。 */
  scrypt?: ScryptParams
  newBatch?: () => string
}): SecretsBackup {
  const { vault } = options
  const newBatch = options.newBatch ?? (() => randomBytes(6).toString('hex'))
  const ready = () => {
    if (vault.status().state !== 'ready') throw new BackupError('vault_unavailable', 503)
  }
  const read = (name: string): { ok: true; value: unknown } | { ok: false } => {
    const result = vault.read(name)
    return result.ok ? { ok: true, value: result.value } : { ok: false }
  }

  async function open(file: string, passphrase: string): Promise<Record<string, unknown>> {
    let value: unknown
    try {
      value = await openSecrets(passphrase, file)
    } catch (error) {
      throw new BackupError(
        error instanceof EnvelopeError && error.code === 'bad_passphrase' ? 'bad_passphrase' : 'invalid',
      )
    }
    if (!isRecord(value) || !isRecord(value.entries)) throw new BackupError('invalid')
    const entries: Record<string, unknown> = {}
    for (const [name, item] of Object.entries(value.entries))
      if (VAULT_NAME.test(name) && !name.startsWith(INTERNAL_PREFIX)) entries[name] = item
    return entries
  }

  const stateOf = (name: string, value: unknown): SecretState => {
    const local = read(name)
    return !local.ok ? 'new' : canonical(local.value) === canonical(value) ? 'same' : 'changed'
  }

  return {
    async export(passphrase) {
      const key = checkPassphrase(passphrase)
      ready()
      const entries: Record<string, unknown> = {}
      for (const name of vault.list()) {
        if (name.startsWith(INTERNAL_PREFIX)) continue
        const value = read(name)
        if (value.ok) entries[name] = value.value
      }
      return {
        file: await sealSecrets(key, { entries }, options.scrypt ?? SCRYPT),
        count: Object.keys(entries).length,
        envelope: { format: ENVELOPE_FORMAT, version: ENVELOPE_VERSION },
      }
    },

    async inspect(file, passphrase) {
      ready()
      if (passphrase === undefined || passphrase === '') return { locked: true }
      const entries = await open(file, passphrase)
      return { items: Object.entries(entries).map(([name, value]) => ({ name, state: stateOf(name, value) })) }
    },

    async apply(file, passphrase, names) {
      const key = checkPassphrase(passphrase)
      ready()
      const entries = await open(file, key)
      const picked = names.filter((name) => name in entries && stateOf(name, entries[name]) !== 'same')
      const batch = newBatch()
      const before: Record<string, unknown> = {}
      for (const name of picked) {
        const local = read(name)
        before[name] = local.ok ? local.value : null
      }
      if (picked.length > 0) vault.write(undoName(batch), before)
      const written: SecretsApplied['written'] = []
      const failed: string[] = []
      for (const name of picked) {
        try {
          vault.write(name, entries[name])
          written.push({ name, op: before[name] === null ? 'created' : 'replaced' })
        } catch {
          failed.push(name)
        }
      }
      if (failed.length > 0 && picked.length > 0) {
        try {
          if (written.length === 0) vault.remove(undoName(batch))
          else
            vault.write(
              undoName(batch),
              Object.fromEntries(written.map((item) => [item.name, before[item.name]])),
            )
        } catch {
          // 保险箱写不进时保留原快照，避免丢旧值
        }
      }
      return { batch, written, failed }
    },

    undo(batch) {
      ready()
      if (!BATCH.test(batch)) throw new BackupError('invalid')
      // 响应丢失后重试：已有不含密钥值的完成标记就直接报成功，不再重复写回旧值
      if (vault.read(doneName(batch)).ok) {
        try {
          vault.remove(undoName(batch))
        } catch {
          // 快照可能已删
        }
        return { restored: 0, failed: [] }
      }
      const stored = vault.read(undoName(batch))
      if (!stored.ok || !isRecord(stored.value)) throw new BackupError('no_undo', 404)
      let restored = 0
      const failed: string[] = []
      const remaining: Record<string, unknown> = {}
      for (const [name, value] of Object.entries(stored.value)) {
        if (!VAULT_NAME.test(name) || name.startsWith(INTERNAL_PREFIX)) continue
        try {
          if (value === null) vault.remove(name)
          else vault.write(name, value)
          restored++
        } catch {
          failed.push(name)
          remaining[name] = value
        }
      }
      if (failed.length > 0) {
        // 还有没恢复成功的：快照不能删；已恢复的从快照里移走，重试不再盖掉
        if (restored > 0) {
          try {
            vault.write(undoName(batch), remaining)
          } catch {
            // 缩减失败时保留原快照，确保旧值不丢
          }
        }
        return { restored, failed }
      }
      // 全部恢复成功：先写不含任何密钥名与值的完成标记，再删快照
      vault.write(doneName(batch), { done: true })
      vault.remove(undoName(batch))
      return { restored, failed }
    },
  }
}
