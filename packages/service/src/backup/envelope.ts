// SPDX-License-Identifier: AGPL-3.0-only
// 备份里密钥的口令信封（#2925）：密钥只在本机服务里解开，装进备份前用人给的口令加密，明文不出服务。
// 做法：scrypt 从口令派生 32 字节的钥匙，AES-256-GCM 加密整份 {名字: 值}；盐与 iv 每次随机。格式名与版本写在信封里，也写进备份的 manifest。
// 版本不对、参数超出下面的上限直接拒绝，不迁移；口令错与文件被改过在 GCM 校验上分不开，一律按「口令不对」回答。

import {
  createCipheriv,
  createDecipheriv,
  randomBytes,
  scrypt as scryptCallback,
  type ScryptOptions,
} from 'node:crypto'
import { parseJsonUnknown } from '../safe-json.ts'

export const ENVELOPE_FORMAT = 'katana-secrets'
export const ENVELOPE_VERSION = 1

/** 口令至少 8 个字符：NIST SP 800-63B 5.1.1.1 的下限，Raycast 的导出口令也是 8 位（2026-12-20 读）。 */
export const MIN_PASSPHRASE = 8
/** 口令上限只防请求里塞超长串，128 个字符够用（待定）。 */
export const MAX_PASSPHRASE = 128

export type ScryptParams = { N: number; r: number; p: number }

/** OWASP Password Storage Cheat Sheet 给 scrypt 的最低参数：N=2^17、r=8、p=1（2026-12-20 读），约 128 MiB 内存。 */
export const SCRYPT: ScryptParams = { N: 2 ** 17, r: 8, p: 1 }
/** 读别人的信封时参数的上限：防一份改过的信封让服务吃掉几 GB 内存。N 到 2^20（1 GiB）为止。 */
const LIMIT = { N: 2 ** 20, r: 16, p: 4 }

const AAD = Buffer.from(`${ENVELOPE_FORMAT}:v${ENVELOPE_VERSION}`, 'utf8')

export type Envelope = {
  format: typeof ENVELOPE_FORMAT
  version: typeof ENVELOPE_VERSION
  kdf: { name: 'scrypt'; salt: string } & ScryptParams
  cipher: 'aes-256-gcm'
  iv: string
  tag: string
  data: string
}

export class EnvelopeError extends Error {
  readonly code: 'bad_passphrase' | 'invalid_envelope'
  constructor(code: 'bad_passphrase' | 'invalid_envelope') {
    super(code)
    this.name = 'EnvelopeError'
    this.code = code
  }
}

const derive = (passphrase: string, salt: Buffer, params: ScryptParams) =>
  new Promise<Buffer>((resolve, reject) => {
    const options: ScryptOptions = { ...params, maxmem: 128 * params.N * params.r * params.p + 32 * 1024 * 1024 }
    scryptCallback(passphrase.normalize('NFC'), salt, 32, options, (error, key) =>
      error ? reject(error) : resolve(key),
    )
  })

export async function sealSecrets(passphrase: string, value: unknown, params: ScryptParams = SCRYPT): Promise<string> {
  const salt = randomBytes(16)
  const iv = randomBytes(12)
  const key = await derive(passphrase, salt, params)
  const cipher = createCipheriv('aes-256-gcm', key, iv)
  cipher.setAAD(AAD)
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  const envelope: Envelope = {
    format: ENVELOPE_FORMAT,
    version: ENVELOPE_VERSION,
    kdf: { name: 'scrypt', salt: salt.toString('base64'), ...params },
    cipher: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  }
  return JSON.stringify(envelope)
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const positiveInt = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= max

function parseEnvelope(text: string): Envelope {
  let value: unknown
  try {
    value = parseJsonUnknown(text)
  } catch {
    throw new EnvelopeError('invalid_envelope')
  }
  if (
    !isRecord(value) ||
    value.format !== ENVELOPE_FORMAT ||
    value.version !== ENVELOPE_VERSION ||
    value.cipher !== 'aes-256-gcm' ||
    !isRecord(value.kdf) ||
    value.kdf.name !== 'scrypt' ||
    typeof value.kdf.salt !== 'string' ||
    !positiveInt(value.kdf.N, LIMIT.N) ||
    (value.kdf.N & (value.kdf.N - 1)) !== 0 ||
    !positiveInt(value.kdf.r, LIMIT.r) ||
    !positiveInt(value.kdf.p, LIMIT.p) ||
    typeof value.iv !== 'string' ||
    typeof value.tag !== 'string' ||
    typeof value.data !== 'string'
  )
    throw new EnvelopeError('invalid_envelope')
  return value as Envelope
}

export async function openSecrets(passphrase: string, text: string): Promise<unknown> {
  const envelope = parseEnvelope(text)
  const { N, r, p, salt } = envelope.kdf
  const key = await derive(passphrase, Buffer.from(salt, 'base64'), { N, r, p })
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.iv, 'base64'))
    decipher.setAAD(AAD)
    decipher.setAuthTag(Buffer.from(envelope.tag, 'base64'))
    const plain = Buffer.concat([decipher.update(Buffer.from(envelope.data, 'base64')), decipher.final()])
    return parseJsonUnknown(plain.toString('utf8'))
  } catch {
    throw new EnvelopeError('bad_passphrase')
  }
}
