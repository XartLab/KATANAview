// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { loadVaultInit, type SafeStorageLike } from './master-key.ts'

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'katana-master-key-'))
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
  vi.restoreAllMocks()
})

/** 假的 safeStorage：把明文翻转字节再加个前缀，能解回来，也能看出「存下来的不是明文」。 */
function fakeSafeStorage(overrides: Partial<SafeStorageLike> = {}): SafeStorageLike {
  return {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'gnome_libsecret',
    encryptString: (plain) => Buffer.concat([Buffer.from('enc:'), Buffer.from(plain, 'utf8').reverse()]),
    decryptString: (encrypted) => {
      if (!encrypted.subarray(0, 4).equals(Buffer.from('enc:'))) throw new Error('解不开')
      return Buffer.from(encrypted.subarray(4)).reverse().toString('utf8')
    },
    ...overrides,
  }
}

describe('保险箱的主密钥', () => {
  it('第一次生成 32 字节随机密钥，存盘的是钥匙串加密过的，不是明文', () => {
    const result = loadVaultInit({
      directory,
      safeStorage: fakeSafeStorage(),
      platform: 'linux',
      random: (size) => Buffer.alloc(size, 7),
    })
    expect(result).toEqual({ directory, masterKey: Buffer.alloc(32, 7).toString('base64') })
    expect(readdirSync(directory)).toEqual(['master-key.bin'])
    const stored = readFileSync(join(directory, 'master-key.bin'))
    expect(stored.toString('utf8')).not.toContain(Buffer.alloc(32, 7).toString('base64'))
    expect(stored.subarray(0, 4).toString()).toBe('enc:')
  })

  it('再次启动读回同一把，不重新生成', () => {
    const first = loadVaultInit({ directory, safeStorage: fakeSafeStorage(), platform: 'darwin' })
    const second = loadVaultInit({
      directory,
      safeStorage: fakeSafeStorage(),
      platform: 'darwin',
      random: () => {
        throw new Error('不该再生成')
      },
    })
    expect(second).toEqual(first)
  })

  it('旧的主密钥解不开（钥匙串被重置）就换一把新的', () => {
    const first = loadVaultInit({ directory, safeStorage: fakeSafeStorage(), platform: 'win32' })
    const reset = fakeSafeStorage({
      decryptString: () => {
        throw new Error('解不开')
      },
    })
    const second = loadVaultInit({ directory, safeStorage: reset, platform: 'win32' })
    expect(second).toMatchObject({ directory })
    expect(second).not.toEqual(first)
  })

  it('系统钥匙串不可用就明说不可用，不存任何东西', () => {
    const result = loadVaultInit({
      directory,
      safeStorage: fakeSafeStorage({ isEncryptionAvailable: () => false }),
      platform: 'win32',
    })
    expect(result).toHaveProperty('unavailable')
    expect(readdirSync(directory)).toEqual([])
  })

  it('Linux 上落到 basic_text（写死口令）等于没有钥匙串，同样不可用', () => {
    for (const backend of ['basic_text', 'unknown']) {
      const result = loadVaultInit({
        directory,
        safeStorage: fakeSafeStorage({ getSelectedStorageBackend: () => backend }),
        platform: 'linux',
      })
      expect(result).toHaveProperty('unavailable')
    }
    expect(readdirSync(directory)).toEqual([])
  })

  it('加密出错也是不可用，说法里不带内部错误', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const result = loadVaultInit({
      directory,
      safeStorage: fakeSafeStorage({
        encryptString: () => {
          throw new Error('keychain exploded /secret/path')
        },
      }),
      platform: 'darwin',
    })
    expect(result).toHaveProperty('unavailable')
    expect(JSON.stringify(result)).not.toContain('exploded')
    expect(readdirSync(directory)).toEqual([])
  })
})
