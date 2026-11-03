// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { createMemoryVault } from '../../../dev/memory-vault.ts'
import { createUnavailableVault } from '../../../secrets/vault.ts'
import {
  CONNECTION_ID,
  createConnectionStore,
  parseCredentials,
  parseRecord,
  redact,
  vaultNameOf,
} from './credentials.ts'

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

describe('每个连接一个保险箱名', () => {
  const record = (env: 'demo' | 'live' = 'demo') => ({ provider: 'okx' as const, env, credentials: good })

  it('存进 conn-<id> 再读出来；删掉后是 none；两个连接互不相干', () => {
    const vault = createMemoryVault()
    const store = createConnectionStore(vault)
    expect(store.load('demo-main')).toEqual({ state: 'none' })
    store.save('demo-main', record())
    store.save('live-main', record('live'))
    expect(vault.names()).toEqual(['conn-demo-main', 'conn-live-main'])
    expect(store.load('demo-main')).toEqual({ state: 'ok', record: record() })
    expect(store.load('live-main')).toMatchObject({ state: 'ok', record: { env: 'live' } })
    store.remove('demo-main')
    expect(store.load('demo-main')).toEqual({ state: 'none' })
    expect(store.load('live-main')).toMatchObject({ state: 'ok' })
  })

  it('列表只有元数据：id、提供方、环境，序列化之后找不到任何一段密钥', () => {
    const vault = createMemoryVault()
    const store = createConnectionStore(vault)
    store.save('demo-main', record())
    store.save('live-main', record('live'))
    vault.write('source-binance', { token: 'NOT-A-CONNECTION-TOKEN' })
    const listed = store.list()
    expect(listed).toEqual([
      { id: 'demo-main', provider: 'okx', env: 'demo', state: 'ok' },
      { id: 'live-main', provider: 'okx', env: 'live', state: 'ok' },
    ])
    for (const secret of Object.values(good)) expect(JSON.stringify(listed)).not.toContain(secret)
  })

  it('保险箱里的内容格式不对：unreadable（列表里也有这一行），要求重新填写', () => {
    const vault = createMemoryVault()
    vault.write('conn-broken', { apiKey: 1 })
    const store = createConnectionStore(vault)
    expect(store.load('broken')).toMatchObject({ state: 'unreadable' })
    expect(store.list()).toEqual([
      { id: 'broken', state: 'unreadable', message: expect.objectContaining({ id: 'service.credentials.badStored' }) },
    ])
  })

  it('保险箱用不了：load 是 unavailable，列表是空的，save 抛错', () => {
    const store = createConnectionStore(createUnavailableVault('没有钥匙串'))
    expect(store.load('demo-main')).toMatchObject({ state: 'unavailable', message: '没有钥匙串' })
    expect(store.list()).toEqual([])
    expect(() => store.save('demo-main', record())).toThrow('没有钥匙串')
  })

  it('连接 id 的规矩：不合规矩的不能当保险箱名', () => {
    for (const id of ['', 'Demo', '1abc', 'a_b', 'a'.repeat(44)]) expect(CONNECTION_ID.test(id)).toBe(false)
    expect(CONNECTION_ID.test('a'.repeat(43))).toBe(true)
    // 43 个字符的 id 加上 conn- 正好是保险箱允许的最长名字（48）
    expect(() => createMemoryVault().write(vaultNameOf('a'.repeat(43)), {})).not.toThrow()
  })
})

describe('校验一个连接的请求体', () => {
  it('provider 与 env 要对，错误说明不带密钥', () => {
    expect(parseRecord({ provider: 'okx', env: 'live', ...good })).toMatchObject({ ok: true, record: { env: 'live' } })
    for (const body of [
      { env: 'demo', ...good },
      { provider: 'binance', env: 'demo', ...good },
      { provider: 'okx', env: 'paper', ...good },
      { provider: 'okx', ...good },
      { provider: 'okx', env: 'demo', ...good, passphrase: undefined },
    ]) {
      const parsed = parseRecord(body)
      expect(parsed.ok).toBe(false)
      for (const secret of Object.values(good)) expect(JSON.stringify(parsed)).not.toContain(secret)
    }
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
