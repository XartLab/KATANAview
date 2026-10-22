// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../../../dev/memory-vault.ts'
import { createUnavailableVault } from '../../../secrets/vault.ts'
import { createCredentialStore, OKX_VAULT_NAME, parseCredentials, redact } from './credentials.ts'

const good = { apiKey: 'abcd-1234-efgh', apiSecret: 'SECRETSECRET0123456789', passphrase: 'Pass phrase 9' }

describe('校验界面交来的密钥', () => {
  it('三段都填对：去掉首尾空白后收下', () => {
    expect(parseCredentials({ ...good, apiKey: `  ${good.apiKey}  ` })).toEqual({ ok: true, credentials: good })
  })

  it('缺一段、空、太长、有不可见字符都拒，错误说明里不带任何一段的内容', () => {
    const bad: unknown[] = [
      null,
      [],
      'text',
      { ...good, apiKey: undefined },
      { ...good, apiSecret: '   ' },
      { ...good, passphrase: 'x'.repeat(300) },
      { ...good, apiKey: 'has space inside' },
      { ...good, apiSecret: 'ctrl\u0001char' },
      { ...good, extra: 'LEAKME-extra-field-value' },
    ]
    for (const body of bad) {
      const parsed = parseCredentials(body)
      expect(parsed.ok).toBe(false)
      const text = JSON.stringify(parsed)
      for (const secret of [...Object.values(good), 'LEAKME-extra-field-value']) expect(text).not.toContain(secret)
    }
  })
})

describe('存取', () => {
  it('存进保险箱再读出来；删掉后是 none', () => {
    const vault = createMemoryVault()
    const store = createCredentialStore(vault)
    expect(store.load()).toEqual({ state: 'none' })
    store.save(good)
    expect(vault.names()).toEqual([OKX_VAULT_NAME])
    expect(store.load()).toEqual({ state: 'ok', credentials: good })
    store.remove()
    expect(store.load()).toEqual({ state: 'none' })
  })

  it('保险箱里的内容格式不对：unreadable，要求重新填写', () => {
    const vault = createMemoryVault()
    vault.write(OKX_VAULT_NAME, { apiKey: 1 })
    expect(createCredentialStore(vault).load()).toMatchObject({ state: 'unreadable' })
  })

  it('保险箱用不了：load 是 unavailable，save 抛错', () => {
    const store = createCredentialStore(createUnavailableVault('没有钥匙串'))
    expect(store.load()).toMatchObject({ state: 'unavailable', message: '没有钥匙串' })
    expect(() => store.save(good)).toThrow('没有钥匙串')
  })
})

describe('脱敏', () => {
  it('文字里出现的各段密钥都换成 ***', () => {
    const text = `key=${good.apiKey} secret=${good.apiSecret} pass=${good.passphrase} ok`
    const cleaned = redact(text, good)
    for (const secret of Object.values(good)) expect(cleaned).not.toContain(secret)
    expect(cleaned).toContain('***')
    expect(redact('nothing here', good)).toBe('nothing here')
    expect(redact(text, null)).toBe(text)
  })
})
