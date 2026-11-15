// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import {
  checkedProxy,
  chooseProxy,
  customProxyUrl,
  describeEffective,
  parsePreferences,
  parseProxyUpdate,
} from './proxy-config.ts'
import type { ProxyState } from './proxy-config.ts'

const OKX = 'https://www.okx.com/api/v5/public/time'
const CUSTOM = { type: 'http', host: '127.0.0.1', port: 7890 } as const

const state = (patch: Partial<ProxyState> & { mode?: 'system' | 'none' | 'custom' } = {}): ProxyState => ({
  preferences: { mode: patch.mode ?? 'system', custom: patch.preferences?.custom ?? null },
  credentials: patch.credentials ?? null,
  hostProxy: patch.hostProxy ?? null,
})

function clearEnv() {
  for (const key of [
    'HTTPS_PROXY',
    'https_proxy',
    'HTTP_PROXY',
    'http_proxy',
    'ALL_PROXY',
    'all_proxy',
    'NO_PROXY',
    'no_proxy',
  ])
    vi.stubEnv(key, '')
}

afterEach(() => vi.unstubAllEnvs())

describe('取地址的次序：设置 > 环境变量 > 直连', () => {
  it('跟随系统：外壳给的系统代理优先于环境变量', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    expect(chooseProxy(state({ hostProxy: 'http://127.0.0.1:7890' }), OKX)).toEqual({
      proxy: 'http://127.0.0.1:7890',
      source: 'system',
    })
  })

  it('跟随系统：系统说直连（或没有外壳）就读环境变量', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    expect(chooseProxy(state(), OKX)).toEqual({ proxy: 'http://env.example:1', source: 'environment' })
    vi.stubEnv('HTTPS_PROXY', '')
    vi.stubEnv('https_proxy', 'http://lower.example:2')
    expect(chooseProxy(state(), OKX)?.proxy).toBe('http://lower.example:2')
  })

  it('跟随系统：都没有就直连', () => {
    clearEnv()
    expect(chooseProxy(state(), OKX)).toBeNull()
  })

  it('NO_PROXY 只管环境变量这条路', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    vi.stubEnv('NO_PROXY', '.okx.com')
    expect(chooseProxy(state(), OKX)).toBeNull()
    expect(chooseProxy(state({ hostProxy: 'http://127.0.0.1:7890' }), OKX)?.source).toBe('system')
  })

  it('不用代理：环境变量设了也直连', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    expect(chooseProxy(state({ mode: 'none', hostProxy: 'http://127.0.0.1:7890' }), OKX)).toBeNull()
  })

  it('自定义：用填的这个，压过系统代理与环境变量', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    expect(
      chooseProxy(
        state({ mode: 'custom', preferences: { mode: 'custom', custom: CUSTOM }, hostProxy: 'http://sys:1' }),
        OKX,
      ),
    ).toEqual({ proxy: 'http://127.0.0.1:7890', source: 'custom' })
  })

  it('WebSocket 的地址折成 http(s) 再查环境变量', () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://env.example:1')
    expect(chooseProxy(state(), 'wss://ws.okx.com:8443/ws/v5/public')?.source).toBe('environment')
  })
})

describe('自定义代理拼成地址', () => {
  it('HTTP：没有凭据不带 @', () => {
    expect(customProxyUrl(CUSTOM, null)).toBe('http://127.0.0.1:7890')
    expect(customProxyUrl(CUSTOM, { username: '', password: '' })).toBe('http://127.0.0.1:7890')
  })

  it('SOCKS5 用 socks5h（域名交给代理解析）', () => {
    expect(customProxyUrl({ type: 'socks5', host: 'proxy.example', port: 1080 }, null)).toBe(
      'socks5h://proxy.example:1080',
    )
  })

  it('用户名和密码里的特殊字符转义，不会改变地址的结构', () => {
    const url = new URL(customProxyUrl(CUSTOM, { username: 'a@b', password: 'p:/?#w d' }))
    expect(url.hostname).toBe('127.0.0.1')
    expect(decodeURIComponent(url.username)).toBe('a@b')
    expect(decodeURIComponent(url.password)).toBe('p:/?#w d')
  })

  it('IPv6 字面量加方括号', () => {
    expect(customProxyUrl({ type: 'http', host: '::1', port: 8080 }, null)).toBe('http://[::1]:8080')
  })
})

describe('请求体解析', () => {
  it('三种模式；自定义要类型、主机、端口', () => {
    expect(parseProxyUpdate({ mode: 'system' })).toEqual({ ok: true, update: { mode: 'system' } })
    expect(parseProxyUpdate({ mode: 'none' })).toEqual({ ok: true, update: { mode: 'none' } })
    expect(parseProxyUpdate({ mode: 'custom', type: 'socks5', host: ' proxy.example ', port: 1080 })).toEqual({
      ok: true,
      update: { mode: 'custom', custom: { type: 'socks5', host: 'proxy.example', port: 1080 } },
    })
    expect(parseProxyUpdate({ mode: 'custom' }).ok).toBe(false)
  })

  it.each([
    ['端口超范围', { mode: 'custom', type: 'http', host: 'a.example', port: 70000 }],
    ['端口不是整数', { mode: 'custom', type: 'http', host: 'a.example', port: 80.5 }],
    ['端口是字符串', { mode: 'custom', type: 'http', host: 'a.example', port: '80' }],
    ['类型不认得', { mode: 'custom', type: 'ftp', host: 'a.example', port: 80 }],
    ['主机里带 @', { mode: 'custom', type: 'http', host: 'u:p@a.example', port: 80 }],
    ['主机里带斜杠', { mode: 'custom', type: 'http', host: 'a.example/x', port: 80 }],
    ['主机为空', { mode: 'custom', type: 'http', host: ' ', port: 80 }],
    ['模式不认得', { mode: 'pac' }],
    ['不选自定义也给了坏字段', { mode: 'system', type: 'http', host: '', port: 80 }],
    ['凭据不是对象', { mode: 'custom', type: 'http', host: 'a.example', port: 80, auth: 'x' }],
  ])('%s：不收', (_name, body) => {
    expect(parseProxyUpdate(body).ok).toBe(false)
  })

  it('凭据：不给是保留（没有 auth 键）、null 是清掉、对象是换掉', () => {
    const base = { mode: 'custom', type: 'http', host: 'a.example', port: 80 }
    expect(parseProxyUpdate(base)).toMatchObject({
      ok: true,
      update: expect.not.objectContaining({ auth: expect.anything() }),
    })
    expect(parseProxyUpdate({ ...base, auth: null })).toMatchObject({ ok: true, update: { auth: null } })
    expect(parseProxyUpdate({ ...base, auth: { username: 'u', password: 'p' } })).toMatchObject({
      ok: true,
      update: { auth: { username: 'u', password: 'p' } },
    })
  })

  it('错误回答只有固定的一句话，不回显请求体', () => {
    const bad = parseProxyUpdate({
      mode: 'custom',
      type: 'http',
      host: 'secret-host@x',
      port: 80,
      auth: { username: 'hunter2' },
    })
    expect(JSON.stringify(bad)).not.toContain('hunter2')
    expect(JSON.stringify(bad)).not.toContain('secret-host')
  })
})

describe('偏好文件', () => {
  it('合格的读出来，不合格的整份不要', () => {
    expect(parsePreferences({ v: 1, mode: 'custom', custom: CUSTOM })).toEqual({ mode: 'custom', custom: CUSTOM })
    expect(parsePreferences({ v: 1, mode: 'none', custom: null })).toEqual({ mode: 'none', custom: null })
    expect(parsePreferences({ v: 2, mode: 'none' })).toBeNull()
    expect(parsePreferences({ v: 1, mode: 'custom', custom: null })).toBeNull()
    expect(parsePreferences({ v: 1, mode: 'system', custom: { type: 'http', host: 'x', port: 0 } })).toBeNull()
    expect(parsePreferences('x')).toBeNull()
  })
})

describe('检查与描述代理地址', () => {
  it('坏地址、不认得的协议抛不带地址的错', () => {
    for (const bad of ['http://user:pass@[', 'ftp://user:pass@proxy.example:8080']) {
      expect(() => checkedProxy(bad)).toThrow('Invalid proxy configuration')
      try {
        checkedProxy(bad)
      } catch (error) {
        expect((error as Error).message).not.toContain('pass')
      }
    }
  })

  it('现在实际走哪里：只有协议、主机、端口，没有凭据', () => {
    clearEnv()
    const described = describeEffective(
      state({
        mode: 'custom',
        preferences: { mode: 'custom', custom: CUSTOM },
        credentials: { username: 'u', password: 'secret' },
      }),
      OKX,
    )
    expect(described).toEqual({ source: 'custom', scheme: 'http', host: '127.0.0.1', port: 7890 })
    expect(JSON.stringify(described)).not.toContain('secret')
    expect(describeEffective(state(), OKX)).toEqual({ source: 'direct' })
    vi.stubEnv('HTTPS_PROXY', 'ftp://x:y@bad.example')
    expect(describeEffective(state(), OKX)).toEqual({ source: 'invalid' })
  })
})
