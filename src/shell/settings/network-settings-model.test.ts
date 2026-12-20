// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { ProxyState } from '../../connections/service/network-proxy'
import { changeOf, customOf, draftOf, isDirty, portOf, schemeLabel } from './network-settings-model'

const STATE: ProxyState = {
  mode: 'custom',
  custom: { type: 'socks5', host: 'proxy.example', port: 1080 },
  credentials: 'saved',
  vault: { state: 'ready' },
  persistent: true,
  effective: { source: 'direct' },
}
const SYSTEM: ProxyState = { ...STATE, mode: 'system', custom: null, credentials: 'none' }

describe('端口', () => {
  it.each([
    ['1', 1],
    ['7890', 7890],
    [' 65535 ', 65535],
    ['0', null],
    ['65536', null],
    ['', null],
    ['80.5', null],
    ['80a', null],
    ['-1', null],
    ['123456', null],
  ])('%j', (text, expected) => {
    expect(portOf(text)).toBe(expected)
  })
})

describe('草稿', () => {
  it('从服务的现状来：凭据不回显，输入框是空的、没碰过', () => {
    expect(draftOf(STATE)).toEqual({
      mode: 'custom',
      kind: 'socks5',
      host: 'proxy.example',
      port: '1080',
      username: '',
      password: '',
      authTouched: false,
    })
    expect(draftOf(SYSTEM)).toMatchObject({ mode: 'system', kind: 'http', host: '', port: '' })
  })

  it('自定义要主机和合格的端口都有才成一次修改；host 前后空白去掉', () => {
    const draft = { ...draftOf(STATE), host: ' h.example ', port: '80' }
    expect(customOf(draft)).toEqual({ type: 'socks5', host: 'h.example', port: 80 })
    expect(changeOf({ ...draft, port: '' })).toBeNull()
    expect(changeOf({ ...draft, host: ' ' })).toBeNull()
    expect(changeOf({ ...draftOf(SYSTEM), mode: 'custom' })).toBeNull()
  })

  it('不选自定义：只带模式，自定义的字段填了也一起带（服务记着，切回来不用重填）', () => {
    expect(changeOf(draftOf(SYSTEM))).toEqual({ mode: 'system' })
    expect(changeOf({ ...draftOf(STATE), mode: 'none' })).toEqual({
      mode: 'none',
      custom: { type: 'socks5', host: 'proxy.example', port: 1080 },
    })
  })

  it('凭据：没碰过不带；碰过两样都空是清掉；否则换成填的', () => {
    const base = draftOf(STATE)
    expect(changeOf(base)).not.toHaveProperty('auth')
    expect(changeOf({ ...base, authTouched: true })).toMatchObject({ auth: null })
    expect(changeOf({ ...base, authTouched: true, username: 'u', password: '' })).toMatchObject({
      auth: { username: 'u', password: '' },
    })
    expect(changeOf({ ...base, authTouched: true, password: 'p' })).toMatchObject({
      auth: { username: '', password: 'p' },
    })
  })

  it('有没有要保存的改动：模式变了、凭据碰了、自定义的三样变了', () => {
    const base = draftOf(STATE)
    expect(isDirty(base, STATE)).toBe(false)
    expect(isDirty({ ...base, mode: 'none' }, STATE)).toBe(true)
    expect(isDirty({ ...base, authTouched: true }, STATE)).toBe(true)
    expect(isDirty({ ...base, port: '1081' }, STATE)).toBe(true)
    expect(isDirty({ ...base, kind: 'http' }, STATE)).toBe(true)
    expect(isDirty({ ...base, host: '' }, STATE)).toBe(true)
    expect(isDirty(draftOf(SYSTEM), SYSTEM)).toBe(false)
    expect(isDirty({ ...draftOf(SYSTEM), mode: 'custom' }, SYSTEM)).toBe(true)
    expect(isDirty({ ...draftOf(SYSTEM), host: 'typed-but-not-custom' }, SYSTEM)).toBe(false)
  })
})

describe('协议名', () => {
  it.each([
    ['http', 'HTTP'],
    ['https', 'HTTPS'],
    ['socks5h', 'SOCKS5'],
    ['socks5', 'SOCKS5'],
    ['socks4', 'SOCKS4'],
    ['socks4a', 'SOCKS4'],
  ])('%s', (scheme, label) => {
    expect(schemeLabel(scheme)).toBe(label)
  })
})
