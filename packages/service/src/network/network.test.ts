// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createMemoryVault } from '../dev/memory-vault.ts'
import { createUnavailableVault } from '../secrets/vault.ts'
import { createNetwork, NetworkError, PROXY_VAULT_NAME } from './network.ts'

const directories: string[] = []
const servers: Server[] = []
const temp = () => {
  const directory = mkdtempSync(join(tmpdir(), 'katana-network-'))
  directories.push(directory)
  return directory
}
afterEach(async () => {
  vi.unstubAllEnvs()
  for (const directory of directories.splice(0)) rmSync(directory, { recursive: true, force: true })
  await Promise.all(servers.splice(0).map((server) => new Promise<void>((resolve) => server.close(() => resolve()))))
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

async function listen(server: Server) {
  servers.push(server)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return (server.address() as AddressInfo).port
}

const CUSTOM = { type: 'http', host: '127.0.0.1', port: 7890 } as const
const AUTH = { username: 'proxy-user', password: 'proxy-pass-123' }

describe('设置的存取', () => {
  it('默认跟随系统；没有数据目录时不落盘', () => {
    clearEnv()
    const network = createNetwork()
    expect(network.state()).toMatchObject({ mode: 'system', custom: null, credentials: 'none', persistent: false })
    expect(network.state().effective).toEqual({ source: 'direct' })
  })

  it('偏好落在目录的 proxy.json（没有用户名和密码），重开后读回来；凭据在保险箱', () => {
    clearEnv()
    const directory = temp()
    const vault = createMemoryVault()
    const first = createNetwork({ directory, vault })
    first.update({ mode: 'custom', custom: CUSTOM, auth: AUTH })
    const text = readFileSync(join(directory, 'proxy.json'), 'utf8')
    expect(text).not.toContain(AUTH.username)
    expect(text).not.toContain(AUTH.password)
    expect(vault.read(PROXY_VAULT_NAME)).toMatchObject({ ok: true, value: AUTH })
    expect(readdirSync(directory)).toEqual(['proxy.json'])

    const second = createNetwork({ directory, vault })
    expect(second.state()).toMatchObject({ mode: 'custom', custom: CUSTOM, credentials: 'saved', persistent: true })
    expect(second.state().effective).toEqual({ source: 'custom', scheme: 'http', host: '127.0.0.1', port: 7890 })
  })

  it('状态里没有用户名和密码', () => {
    const network = createNetwork({ vault: createMemoryVault() })
    network.update({ mode: 'custom', custom: CUSTOM, auth: AUTH })
    expect(JSON.stringify(network.state())).not.toContain(AUTH.password)
    expect(JSON.stringify(network.state())).not.toContain(AUTH.username)
  })

  it('凭据：不给 auth 保留，null 清掉；切到别的模式自定义的字段留着', () => {
    const vault = createMemoryVault()
    const network = createNetwork({ vault })
    network.update({ mode: 'custom', custom: CUSTOM, auth: AUTH })
    expect(network.update({ mode: 'none' })).toMatchObject({ mode: 'none', custom: CUSTOM, credentials: 'saved' })
    expect(vault.read(PROXY_VAULT_NAME).ok).toBe(true)
    expect(network.update({ mode: 'custom', auth: null })).toMatchObject({ credentials: 'none' })
    expect(vault.read(PROXY_VAULT_NAME).ok).toBe(false)
  })

  it('保险箱用不了：要存凭据就报错且什么也不改；不存凭据照常', () => {
    clearEnv()
    const directory = temp()
    const network = createNetwork({
      directory,
      vault: createUnavailableVault({ id: 'x.unavailable', message: '没有钥匙串' }),
    })
    expect(() => network.update({ mode: 'custom', custom: CUSTOM, auth: AUTH })).toThrow(NetworkError)
    expect(network.state().mode).toBe('system')
    expect(readdirSync(directory)).toEqual([])
    expect(network.update({ mode: 'custom', custom: CUSTOM })).toMatchObject({
      mode: 'custom',
      vault: { state: 'unavailable' },
    })
  })

  it('偏好文件坏了回默认；保险箱里的东西读不出来标 unreadable', () => {
    const directory = temp()
    writeFileSync(join(directory, 'proxy.json'), '{not json')
    const log = vi.fn()
    expect(createNetwork({ directory, log }).state().mode).toBe('system')
    expect(log).toHaveBeenCalled()
    const vault = createMemoryVault()
    vault.write(PROXY_VAULT_NAME, { nonsense: true })
    expect(createNetwork({ vault }).state().credentials).toBe('unreadable')
  })
})

describe('改了设置，连着的连接得到通知', () => {
  it('实际生效的代理变了才通知：改设置、系统代理变了都算，没变不算', () => {
    clearEnv()
    const network = createNetwork({ vault: createMemoryVault() })
    const changed = vi.fn()
    network.onChange(changed)
    network.setSystemProxy('http://127.0.0.1:7890')
    expect(changed).toHaveBeenCalledTimes(1)
    network.setSystemProxy('http://127.0.0.1:7890')
    expect(changed).toHaveBeenCalledTimes(1)
    network.update({ mode: 'none' })
    expect(changed).toHaveBeenCalledTimes(2)
    network.update({ mode: 'none' })
    expect(changed).toHaveBeenCalledTimes(2)
    network.update({ mode: 'custom', custom: CUSTOM })
    expect(changed).toHaveBeenCalledTimes(3)
    network.update({ mode: 'custom', auth: AUTH })
    expect(changed).toHaveBeenCalledTimes(4)
  })

  it('取消监听以后不再通知', () => {
    const network = createNetwork()
    const changed = vi.fn()
    network.onChange(changed)()
    network.update({ mode: 'none', custom: CUSTOM })
    network.update({ mode: 'custom' })
    expect(changed).not.toHaveBeenCalled()
  })
})

describe('测试按钮', () => {
  const TIME = JSON.stringify({ code: '0', msg: '', data: [{ ts: '1' }] })
  const fast = { timeoutMs: 400 }

  /** 一个同时当「代理」和「源站」的本机服务：http 目标走绝对地址的 GET，所以它直接回时间接口的样子。 */
  async function fakeProxy(reply: (request: IncomingMessage) => { status: number; body: string } | 'hang') {
    const seen: string[] = []
    const server = createServer((request, response) => {
      seen.push(`${request.method} ${request.url} ${request.headers['proxy-authorization'] ?? ''}`.trim())
      const next = reply(request)
      if (next === 'hang') return
      response.writeHead(next.status, { 'content-type': 'application/json' }).end(next.body)
    })
    return { port: await listen(server), seen }
  }

  it('通：回延迟，请求确实经过了这个代理', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => ({ status: 200, body: TIME }))
    const network = createNetwork({ probe: { url: 'http://okx.test/api/v5/public/time', ...fast } })
    const result = await network.test({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } })
    expect(result).toMatchObject({ ok: true })
    expect(proxy.seen).toEqual(['GET http://okx.test/api/v5/public/time'])
  })

  it('不存：试的设置不改现在的设置', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => ({ status: 200, body: TIME }))
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    await network.test({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } })
    expect(network.state().mode).toBe('system')
  })

  it('不给设置就试现在的', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => ({ status: 200, body: TIME }))
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    network.update({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } })
    expect(await network.test()).toMatchObject({ ok: true })
    expect(proxy.seen).toHaveLength(1)
  })

  it('代理连不上：network，带错误码，不带地址', async () => {
    clearEnv()
    const dead = await fakeProxy(() => 'hang')
    await new Promise<void>((resolve) => servers.pop()!.close(() => resolve()))
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    const result = await network.test({
      mode: 'custom',
      custom: { type: 'http', host: '127.0.0.1', port: dead.port },
      auth: AUTH,
    })
    expect(result).toMatchObject({ ok: false, error: 'network', code: 'ECONNREFUSED' })
    expect(JSON.stringify(result)).not.toContain(AUTH.password)
    expect(JSON.stringify(result)).not.toContain(String(dead.port))
  })

  it('代理不回话：超时', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => 'hang')
    const network = createNetwork({ probe: { url: 'http://okx.test/t', timeoutMs: 150 } })
    expect(
      await network.test({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } }),
    ).toMatchObject({ ok: false, error: 'timeout' })
  })

  it('回来的不是 OKX 的时间接口：response', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => ({ status: 200, body: '<html>captive portal</html>' }))
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    expect(
      await network.test({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } }),
    ).toMatchObject({ ok: false, error: 'response' })
  })

  it('代理要验证（普通请求回 407）：proxy_auth', async () => {
    clearEnv()
    const proxy = await fakeProxy(() => ({ status: 407, body: '' }))
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    expect(
      await network.test({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port: proxy.port } }),
    ).toMatchObject({ ok: false, error: 'proxy_auth' })
  })

  it('代理要验证（CONNECT 回 407，https 目标）：proxy_auth；带的凭据发给了代理', async () => {
    clearEnv()
    const authorizations: string[] = []
    const server = createServer()
    server.on('connect', (request, socket) => {
      authorizations.push(String(request.headers['proxy-authorization']))
      socket.end('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic\r\nContent-Length: 0\r\n\r\n')
    })
    const port = await listen(server)
    const network = createNetwork({ probe: { url: 'https://okx.test/t', ...fast } })
    const result = await network.test({
      mode: 'custom',
      custom: { type: 'http', host: '127.0.0.1', port },
      auth: AUTH,
    })
    expect(result).toMatchObject({ ok: false, error: 'proxy_auth' })
    expect(authorizations).toEqual([`Basic ${Buffer.from(`${AUTH.username}:${AUTH.password}`).toString('base64')}`])
    expect(JSON.stringify(result)).not.toContain(AUTH.password)
  })

  it('地址写坏了的环境变量：network，不回显地址', async () => {
    clearEnv()
    vi.stubEnv('HTTPS_PROXY', 'ftp://leak-user:leak-pass@proxy.example')
    vi.stubEnv('HTTP_PROXY', 'ftp://leak-user:leak-pass@proxy.example')
    const network = createNetwork({ probe: { url: 'http://okx.test/t', ...fast } })
    const result = await network.test()
    expect(result).toMatchObject({ ok: false, error: 'network' })
    expect(JSON.stringify(result)).not.toContain('leak')
  })
})
