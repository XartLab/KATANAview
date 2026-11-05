// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { parseHostMessage, parseServiceMessage } from './protocol.ts'

const NO_KEYCHAIN = { id: 'desktop.vault.keychainUnavailable', message: '没有钥匙串' }

describe('主进程与服务进程的消息', () => {
  it('init 要有 token、来源清单和版本，别的字段不收', () => {
    expect(
      parseHostMessage({ type: 'init', token: 't', allowedOrigins: ['katana://app'], version: '1', extra: 1 }),
    ).toEqual({
      type: 'init',
      token: 't',
      allowedOrigins: ['katana://app'],
      version: '1',
    })
    for (const bad of [
      { type: 'init', token: 't', allowedOrigins: 'katana://app', version: '1' },
      { type: 'init', token: 1, allowedOrigins: [], version: '1' },
      { type: 'init', token: 't', allowedOrigins: [1], version: '1' },
      { type: 'init', token: 't', allowedOrigins: [] },
      { type: 'other' },
      'init',
      null,
    ])
      expect(parseHostMessage(bad)).toBeNull()
    expect(parseHostMessage({ type: 'shutdown' })).toEqual({ type: 'shutdown' })
  })

  it('init 可以带保险箱设置：目录加主密钥，或者「用不了」的原因；设置坏了整条作废', () => {
    const base = { type: 'init', token: 't', allowedOrigins: [], version: '1' }
    expect(parseHostMessage({ ...base, vault: { directory: '/d', masterKey: 'a2V5', extra: 1 } })).toEqual({
      ...base,
      vault: { directory: '/d', masterKey: 'a2V5' },
    })
    expect(parseHostMessage({ ...base, vault: { unavailable: NO_KEYCHAIN } })).toEqual({
      ...base,
      vault: { unavailable: NO_KEYCHAIN },
    })
    expect(parseHostMessage(base)).not.toHaveProperty('vault')
    for (const bad of [
      'x',
      null,
      {},
      { directory: '/d' },
      { masterKey: 'a2V5' },
      { directory: '', masterKey: 'a2V5' },
      { directory: '/d', masterKey: 1 },
      { unavailable: 1 },
      { unavailable: '纯字符串不再收，要消息描述符' },
    ])
      expect(parseHostMessage({ ...base, vault: bad })).toBeNull()
  })

  it('init 可以带系统代理（地址或 null），系统代理变了单独发一条；地址不对整条作废', () => {
    const base = { type: 'init', token: 't', allowedOrigins: [], version: '1' }
    expect(parseHostMessage({ ...base, systemProxy: 'http://127.0.0.1:7890' })).toEqual({
      ...base,
      systemProxy: 'http://127.0.0.1:7890',
    })
    expect(parseHostMessage({ ...base, systemProxy: 'socks5h://127.0.0.1:7891' })).toMatchObject({
      systemProxy: 'socks5h://127.0.0.1:7891',
    })
    expect(parseHostMessage({ ...base, systemProxy: null })).toEqual({ ...base, systemProxy: null })
    expect(parseHostMessage(base)).not.toHaveProperty('systemProxy')
    expect(parseHostMessage({ type: 'system-proxy', url: 'http://h:1' })).toEqual({
      type: 'system-proxy',
      url: 'http://h:1',
    })
    expect(parseHostMessage({ type: 'system-proxy', url: null })).toEqual({ type: 'system-proxy', url: null })
    for (const bad of [1, '', 'h:1', 'ftp://h:1', 'http://[', {}]) {
      expect(parseHostMessage({ ...base, systemProxy: bad })).toBeNull()
      expect(parseHostMessage({ type: 'system-proxy', url: bad })).toBeNull()
    }
    expect(parseHostMessage({ type: 'system-proxy' })).toBeNull()
  })

  it('ready 的端口要是 1–65535 的整数', () => {
    expect(parseServiceMessage({ type: 'ready', port: 5000 })).toEqual({ type: 'ready', port: 5000 })
    for (const bad of [
      { type: 'ready', port: 0 },
      { type: 'ready', port: 65_536 },
      { type: 'ready', port: 1.5 },
      { type: 'ready', port: '1' },
      { type: 'ready' },
      { type: 'x' },
      null,
    ])
      expect(parseServiceMessage(bad)).toBeNull()
  })
})
