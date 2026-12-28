// SPDX-License-Identifier: AGPL-3.0-only
// 密钥保险箱（#405，决策记录 0020 第 3 条）：交易所的 API 密钥加密存盘，主密钥不进这个文件夹。
// 做法照 OpenChart（longsurf-ai/openchart，2026-10-16 读，细节在 #321 的评论；只照思路自己写）：密钥用 AES-256-GCM 加密，
// 主密钥是随机的 32 字节，由桌面外壳的主进程交给系统钥匙串（Electron 的 safeStorage，只有主进程能用，见 packages/desktop/src/master-key.ts），
// 经 utilityProcess 的私有消息通道在启动时交给服务，只活在内存里。拿不到主密钥就是「不可用」：不能存、也读不出来，**不退回明文**。
//
// 为什么没有加原生的钥匙串依赖：safeStorage 在 Electron 里现成、不用重编；服务跑在 utilityProcess 里用不了它，所以由主进程代管主密钥。
// 代价：不经桌面外壳单独起的服务（pnpm dev:service）没有主密钥，开发入口用内存里的保险箱（dev/memory-vault.ts），服务一停就没了。
//
// 加密只用 node:crypto。密文文件是 JSON：{ v, alg, iv, tag, data }（base64）；名字（用途）当附加认证数据，
// 所以把一个密文文件改名、拷到别的用途上是解不开的。写文件先写临时文件再改名，权限 0600、目录 0700（Windows 上无意义，照常设）。
// 这里不是对抗本机恶意程序的安全边界（它能读服务的内存）；防的是密钥落成明文：磁盘、备份、日志、截图里都没有。

import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { textOf, type Message, type Text } from '@katanaview/market/wire/message'
import type { VaultInit } from '../protocol.ts'
import { parseJsonUnknown } from '../safe-json.ts'

export type VaultStatus = { state: 'ready' } | { state: 'unavailable'; reason: Text }

export type VaultRead =
  | { ok: true; value: unknown }
  | {
      ok: false
      /** missing 没存过；unavailable 保险箱用不了；unreadable 存过但解不开（主密钥换了、文件坏了、被改过）。 */
      reason: 'missing' | 'unavailable' | 'unreadable'
      message: Text
    }

export type SecretVault = {
  status(): VaultStatus
  read(name: string): VaultRead
  /** 保险箱不可用时抛 VaultError，不写任何东西。 */
  write(name: string, value: unknown): void
  remove(name: string): void
  /** 现存的名字（只有名字，不碰内容）；用不了的保险箱是空的。 */
  list(): string[]
}

export class VaultError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'VaultError'
  }
}

const NAME = /^[a-z][a-z0-9-]{0,47}$/
const KEY_BYTES = 32
const aad = (name: string) => Buffer.from(`katana-vault:v1:${name}`, 'utf8')

const checkName = (name: string) => {
  if (!NAME.test(name)) throw new VaultError(`保险箱里的名字不合规矩：${name}`)
}

/** 加密一个值（JSON 可表示的）。每次一个新的随机 iv。 */
export function seal(masterKey: Buffer, name: string, value: unknown): string {
  checkName(name)
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', masterKey, iv)
  cipher.setAAD(aad(name))
  const data = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return JSON.stringify({
    v: 1,
    alg: 'aes-256-gcm',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  })
}

/** 解密；主密钥不对、被改过、用途不对都抛错。 */
export function open(masterKey: Buffer, name: string, text: string): unknown {
  checkName(name)
  const blob = parseJsonUnknown(text) as Record<string, unknown>
  if (blob.v !== 1 || blob.alg !== 'aes-256-gcm') throw new VaultError('不认识的密文格式')
  const field = (key: string) => {
    const value = blob[key]
    if (typeof value !== 'string') throw new VaultError('密文缺字段')
    return Buffer.from(value, 'base64')
  }
  const decipher = createDecipheriv('aes-256-gcm', masterKey, field('iv'))
  decipher.setAAD(aad(name))
  decipher.setAuthTag(field('tag'))
  const plain = Buffer.concat([decipher.update(field('data')), decipher.final()])
  return parseJsonUnknown(plain.toString('utf8'))
}

/** 没存过：读不到不算出错，调用方按 reason 分开处理。 */
export const MISSING: Message = /*i18n*/ { id: 'service.vault.missing', message: '没有保存过' }

/** 用不了的保险箱：读写都明说原因，不留任何明文的退路。 */
export function createUnavailableVault(reason: Text): SecretVault {
  return {
    status: () => ({ state: 'unavailable', reason }),
    read: () => ({ ok: false, reason: 'unavailable', message: reason }),
    write() {
      throw new VaultError(textOf(reason))
    },
    remove() {},
    list: () => [],
  }
}

/** 文件保险箱：directory 下一个用途一个 <名字>.enc.json。 */
export function createFileVault(options: { directory: string; masterKey: Buffer }): SecretVault {
  if (options.masterKey.length !== KEY_BYTES)
    return createUnavailableVault(
      /*i18n*/ { id: 'service.vault.badKeyLength', message: '主密钥的长度不对（要 32 字节）' },
    )
  const { directory, masterKey } = options
  const fileOf = (name: string) => {
    checkName(name)
    return join(directory, `${name}.enc.json`)
  }
  return {
    status: () => ({ state: 'ready' }),
    read(name) {
      const file = fileOf(name)
      let text: string
      try {
        text = readFileSync(file, 'utf8')
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
          return { ok: false, reason: 'missing', message: MISSING }
        return {
          ok: false,
          reason: 'unreadable',
          message: /*i18n*/ { id: 'service.vault.fileUnreadable', message: '密钥文件读不出来' },
        }
      }
      try {
        return { ok: true, value: open(masterKey, name, text) }
      } catch {
        // 不把解密库的错误原文放出去（里面没有密钥，但没必要）。
        return {
          ok: false,
          reason: 'unreadable',
          message: /*i18n*/ {
            id: 'service.vault.cannotDecrypt',
            message: '已保存的密钥解不开：主密钥换过、文件被改过或损坏了，需要重新填写',
          },
        }
      }
    },
    write(name, value) {
      const file = fileOf(name)
      const sealed = seal(masterKey, name, value)
      mkdirSync(directory, { recursive: true, mode: 0o700 })
      const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`
      try {
        writeFileSync(temporary, sealed, { mode: 0o600 })
        renameSync(temporary, file)
      } catch (error) {
        rmSync(temporary, { force: true })
        throw error
      }
    },
    remove(name) {
      rmSync(fileOf(name), { force: true })
    },
    list() {
      try {
        return readdirSync(directory)
          .filter((file) => file.endsWith('.enc.json'))
          .map((file) => file.slice(0, -'.enc.json'.length))
          .filter((name) => NAME.test(name))
          .sort()
      } catch {
        return []
      }
    },
  }
}

/** 按主进程交来的设置造保险箱；没有设置（不是桌面外壳拉起的）就是不可用。 */
export function createVaultFromInit(init: VaultInit | undefined): SecretVault {
  if (!init)
    return createUnavailableVault(
      /*i18n*/ {
        id: 'service.vault.noKeychain',
        message: '没有系统钥匙串可用：只有桌面版能保存密钥（开发入口的保险箱在内存里）',
      },
    )
  // 桌面外壳给的原因是它自己写的消息描述符，原样带过去。
  if ('unavailable' in init) return createUnavailableVault(init.unavailable)
  const masterKey = Buffer.from(init.masterKey, 'base64')
  return createFileVault({ directory: init.directory, masterKey })
}
