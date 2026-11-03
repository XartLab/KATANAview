// SPDX-License-Identifier: AGPL-3.0-only
import { randomBytes } from 'node:crypto'
import { copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import {
  createFileVault,
  createUnavailableVault,
  createVaultFromInit,
  open,
  seal,
  VaultError,
  type SecretVault,
} from './vault.ts'

const LOCKED = { id: 'desktop.vault.keychainLocked', message: '钥匙串锁着' }

const SECRET = {
  apiKey: 'AK-very-secret-key',
  apiSecret: 'SECRET-very-secret-value',
  passphrase: 'PASS-very-secret-word',
}

let directory: string
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), 'katana-vault-'))
})
afterEach(() => {
  rmSync(directory, { recursive: true, force: true })
})

describe('文件保险箱', () => {
  it('存进去能读回来，磁盘上的文件里找不到任何一段明文', () => {
    const vault = createFileVault({ directory, masterKey: randomBytes(32) })
    vault.write('okx', SECRET)
    expect(vault.read('okx')).toEqual({ ok: true, value: SECRET })

    const files = readdirSync(directory)
    expect(files).toEqual(['okx.enc.json'])
    const text = readFileSync(join(directory, 'okx.enc.json'), 'utf8')
    for (const plain of Object.values(SECRET)) expect(text).not.toContain(plain)
    if (process.platform !== 'win32') expect(statSync(join(directory, 'okx.enc.json')).mode & 0o777).toBe(0o600)
  })

  it('没存过读出 missing，删除之后也是 missing', () => {
    const vault = createFileVault({ directory, masterKey: randomBytes(32) })
    expect(vault.read('okx')).toMatchObject({ ok: false, reason: 'missing' })
    vault.write('okx', SECRET)
    vault.remove('okx')
    expect(vault.read('okx')).toMatchObject({ ok: false, reason: 'missing' })
    expect(() => vault.remove('okx')).not.toThrow()
  })

  it('每次加密用新的随机 iv：同一个值两次存下来的密文不同', () => {
    const key = randomBytes(32)
    expect(seal(key, 'okx', SECRET)).not.toBe(seal(key, 'okx', SECRET))
  })

  it('主密钥换了读不出来（unreadable），提示里没有密钥内容', () => {
    createFileVault({ directory, masterKey: randomBytes(32) }).write('okx', SECRET)
    const other = createFileVault({ directory, masterKey: randomBytes(32) }).read('okx')
    expect(other).toMatchObject({ ok: false, reason: 'unreadable' })
    for (const plain of Object.values(SECRET)) expect(JSON.stringify(other)).not.toContain(plain)
  })

  it('密文被改过、被改了名拷到别的用途上，都解不开', () => {
    const masterKey = randomBytes(32)
    const vault = createFileVault({ directory, masterKey })
    vault.write('okx', SECRET)
    const file = join(directory, 'okx.enc.json')

    copyFileSync(file, join(directory, 'other.enc.json'))
    expect(vault.read('other')).toMatchObject({ ok: false, reason: 'unreadable' })

    const blob = JSON.parse(readFileSync(file, 'utf8')) as { data: string }
    const data = Buffer.from(blob.data, 'base64')
    data[0] = (data[0] ?? 0) ^ 0xff
    writeFileSync(file, JSON.stringify({ ...blob, data: data.toString('base64') }))
    expect(vault.read('okx')).toMatchObject({ ok: false, reason: 'unreadable' })

    writeFileSync(file, 'not json')
    expect(vault.read('okx')).toMatchObject({ ok: false, reason: 'unreadable' })
  })

  it('名字只收小写字母、数字和短横线，拦住路径穿越', () => {
    const vault = createFileVault({ directory, masterKey: randomBytes(32) })
    for (const bad of ['../x', 'a/b', 'OKX', '', '1x', 'a'.repeat(49)]) {
      expect(() => vault.write(bad, 1)).toThrow(VaultError)
      expect(() => vault.read(bad)).toThrow(VaultError)
    }
    expect(readdirSync(directory)).toEqual([])
  })

  it('open 与 seal 配对，主密钥不对抛错', () => {
    const key = randomBytes(32)
    expect(open(key, 'okx', seal(key, 'okx', SECRET))).toEqual(SECRET)
    expect(() => open(randomBytes(32), 'okx', seal(key, 'okx', SECRET))).toThrow()
  })

  it('写失败不留临时文件', () => {
    // 目录位置被一个普通文件占了：mkdir 失败，什么都不会落盘。
    const blocker = join(directory, 'blocker')
    writeFileSync(blocker, 'x')
    const vault = createFileVault({ directory: join(blocker, 'inside'), masterKey: randomBytes(32) })
    expect(() => vault.write('okx', SECRET)).toThrow()
    expect(readdirSync(directory)).toEqual(['blocker'])
  })
})

describe('用不了的保险箱', () => {
  const unavailable: () => SecretVault = () => createUnavailableVault('没有钥匙串')

  it('读写都明说原因，写不会落任何文件', () => {
    const vault = unavailable()
    expect(vault.status()).toEqual({ state: 'unavailable', reason: '没有钥匙串' })
    expect(vault.read('okx')).toEqual({ ok: false, reason: 'unavailable', message: '没有钥匙串' })
    expect(() => vault.write('okx', SECRET)).toThrow('没有钥匙串')
    expect(readdirSync(directory)).toEqual([])
  })

  it('主密钥长度不对也是不可用，不是用弱密钥凑合', () => {
    const vault = createFileVault({ directory, masterKey: randomBytes(16) })
    expect(vault.status().state).toBe('unavailable')
    expect(() => vault.write('okx', SECRET)).toThrow(VaultError)
  })
})

describe('createVaultFromInit', () => {
  it('没有设置（不是桌面外壳拉起的）是不可用', () => {
    const vault = createVaultFromInit(undefined)
    expect(vault.status().state).toBe('unavailable')
    expect(() => vault.write('okx', SECRET)).toThrow(VaultError)
  })

  it('外壳说用不了，就带着它给的原因', () => {
    expect(createVaultFromInit({ unavailable: LOCKED }).status()).toEqual({
      state: 'unavailable',
      reason: LOCKED,
    })
  })

  it('目录加 base64 主密钥造出能用的保险箱', () => {
    const masterKey = randomBytes(32).toString('base64')
    const vault = createVaultFromInit({ directory, masterKey })
    expect(vault.status()).toEqual({ state: 'ready' })
    vault.write('okx', SECRET)
    expect(createVaultFromInit({ directory, masterKey }).read('okx')).toEqual({ ok: true, value: SECRET })
  })
})
