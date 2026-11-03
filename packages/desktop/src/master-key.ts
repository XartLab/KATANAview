// SPDX-License-Identifier: AGPL-3.0-only
// 密钥保险箱的主密钥（#405，决策记录 0020 第 3 条）：随机的 32 字节，用 Electron 的 safeStorage（macOS 钥匙串、Windows DPAPI、
// Linux 的 libsecret / kwallet）加密后存在用户数据目录里；明文只在内存里，经 utilityProcess 的私有消息通道交给服务。
// 服务（跑在 utilityProcess 里）用不了 safeStorage——它只在主进程里——所以由主进程代管主密钥。
//
// 不退回明文：钥匙串用不了（safeStorage 说不可用，或者 Linux 上落到 basic_text——那是写死在程序里的口令，等于没加密），
// 就交「用不了」和原因，服务据此拒绝保存密钥；不存一份弱加密的凑合。
// 不碰 Electron：safeStorage 由调用方注入，单测用假的。

import { randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { VaultInit } from '@katanaview/service/protocol'
import type { Message } from '@katanaview/service/protocol'

/** Electron safeStorage 用到的那一小部分。 */
export type SafeStorageLike = {
  isEncryptionAvailable(): boolean
  /** 只有 Linux 有：basic_text 与 unknown 说明没有真的钥匙串。 */
  getSelectedStorageBackend?(): string
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
}

const KEY_BYTES = 32
const KEY_FILE = 'master-key.bin'

const unavailable = (reason: Message): VaultInit => ({ unavailable: reason })

export function loadVaultInit(input: {
  /** 保险箱的目录（用户数据目录下），密文与加密后的主密钥都在里面。 */
  directory: string
  safeStorage: SafeStorageLike
  platform: NodeJS.Platform
  /** 单测注入固定的随机数。 */
  random?: (size: number) => Buffer
}): VaultInit {
  const { directory, safeStorage, platform } = input
  const random = input.random ?? randomBytes
  try {
    if (!safeStorage.isEncryptionAvailable())
      return unavailable(
        /*i18n*/ {
          id: 'desktop.vault.keychainUnavailable',
          message: '系统钥匙串不可用，不能保存密钥（Linux 上装好并解锁 libsecret 或 kwallet 后重启）',
        },
      )
    if (platform === 'linux') {
      const backend = safeStorage.getSelectedStorageBackend?.() ?? 'unknown'
      if (backend === 'basic_text' || backend === 'unknown')
        return unavailable(
          /*i18n*/ {
            id: 'desktop.vault.plaintextOnly',
            message: '这台机器没有可用的系统钥匙串（只有写死口令的明文后备），不保存密钥',
          },
        )
    }
    const file = join(directory, KEY_FILE)
    const existing = readStored(file, safeStorage)
    if (existing) return { directory, masterKey: existing.toString('base64') }

    // 第一次，或者旧的主密钥解不开了（钥匙串被重置）：换一把新的，旧的密文因此成了废文件，服务读到会提示重新填写。
    const masterKey = random(KEY_BYTES)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const temporary = `${file}.${randomBytes(6).toString('hex')}.tmp`
    try {
      writeFileSync(temporary, safeStorage.encryptString(masterKey.toString('base64')), { mode: 0o600 })
      renameSync(temporary, file)
    } catch (error) {
      rmSync(temporary, { force: true })
      throw error
    }
    return { directory, masterKey: masterKey.toString('base64') }
  } catch (error) {
    // 错误原文可能带路径，不带密钥；只给一个固定的说法，细节留在主进程的控制台。
    console.error(`密钥保险箱的主密钥没能准备好：${error instanceof Error ? error.message : String(error)}`)
    return unavailable(
      /*i18n*/ {
        id: 'desktop.vault.keychainError',
        message: '系统钥匙串出错，不能保存密钥（详情见桌面外壳的日志）',
      },
    )
  }
}

function readStored(file: string, safeStorage: SafeStorageLike): Buffer | null {
  let encrypted: Buffer
  try {
    encrypted = readFileSync(file)
  } catch {
    return null
  }
  try {
    const key = Buffer.from(safeStorage.decryptString(encrypted), 'base64')
    return key.length === KEY_BYTES ? key : null
  } catch {
    return null
  }
}
