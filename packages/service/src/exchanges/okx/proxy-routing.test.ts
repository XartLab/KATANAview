// SPDX-License-Identifier: AGPL-3.0-only
import { createServer as createHttpServer, type Agent } from 'node:http'
import { request } from 'node:https'
import { createServer as createTcpServer } from 'node:net'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createNetwork } from '../../network/network.ts'
import { createOkxPrivateStream } from './account/stream.ts'
import { createOkxStream } from './stream.ts'

const captured = vi.hoisted(() => ({ options: [] as Array<{ wsUrl?: string; wsOptions?: { agent?: Agent } }> }))

// 保留真实的代理 agent；只替换会连接外网的 OKX 客户端，观察生产代码传给它的选项。
vi.mock('okx-api', () => ({
  WebsocketClient: class {
    constructor(options: { wsUrl?: string; wsOptions?: { agent?: Agent } }) {
      captured.options.push(options)
    }
    on() {}
    closeAll() {}
  },
}))

afterEach(() => {
  captured.options.length = 0
  vi.unstubAllEnvs()
})

const streams = [
  {
    name: 'public',
    host: 'ws.okx.com',
    open: (wsUrl?: string) => createOkxStream({ wsUrl, log: () => {}, network: createNetwork() }),
  },
  {
    name: 'private demo',
    host: 'wspap.okx.com',
    open: (wsUrl?: string) =>
      createOkxPrivateStream({
        wsUrl,
        credentials: { apiKey: 'test-key', apiSecret: 'test-secret', passphrase: 'test-passphrase' },
        log: () => {},
        network: createNetwork(),
      }),
  },
]

function clearProxyEnv() {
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

// 在正式主机名上使用本机端口及固定 DNS，记录实际 TCP/CONNECT 路由；不访问外网。
async function route(host: string, open: (wsUrl?: string) => { close(): void }, noProxy: string, useProxy = true) {
  const direct = createTcpServer((socket) => {
    directHits++
    socket.destroy()
  })
  let directHits = 0
  const connects: string[] = []
  const proxy = createHttpServer()
  proxy.on('connect', (req, socket) => {
    connects.push(req.url ?? '')
    socket.destroy()
  })
  await Promise.all([
    new Promise<void>((resolve) => direct.listen(0, '127.0.0.1', resolve)),
    new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve)),
  ])
  const port = (direct.address() as AddressInfo).port
  const proxyPort = (proxy.address() as AddressInfo).port
  clearProxyEnv()
  if (useProxy) vi.stubEnv('HTTPS_PROXY', `http://127.0.0.1:${proxyPort}`)
  vi.stubEnv('NO_PROXY', noProxy)
  const stream = open()
  const agent = captured.options.at(-1)?.wsOptions?.agent
  try {
    await new Promise<void>((resolve, reject) => {
      const req = request({
        hostname: host,
        port,
        path: '/ws/v5/public',
        agent,
        headers: { upgrade: 'websocket' },
        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, [{ address: '127.0.0.1', family: 4 }])
          else callback(null, '127.0.0.1', 4)
        },
      })
      req.setTimeout(2000, () => req.destroy(new Error('route timeout')))
      req.on('error', (error) => (error.message === 'route timeout' ? reject(error) : resolve()))
      req.end()
    })
    return { directHits, connects, target: `${host}:${port}` }
  } finally {
    stream.close()
    agent?.destroy()
    await Promise.all([
      new Promise<void>((resolve) => direct.close(() => resolve())),
      new Promise<void>((resolve) => proxy.close(() => resolve())),
    ])
  }
}

// 设置默认是「跟随系统」，没有外壳时就是读环境变量：这里的用例锁住环境变量那一路的语义（HTTPS_PROXY、NO_PROXY、坏地址）。
describe.each(streams)('OKX $name WebSocket 代理路由（环境变量）', ({ host, open }) => {
  it('HTTPS_PROXY 有值且目标不匹配 NO_PROXY 时经 CONNECT', async () => {
    const result = await route(host, open, 'other.example')
    expect(result.connects).toEqual([result.target])
    expect(result.directHits).toBe(0)
  })

  it.each(['*', '.okx.com'])('NO_PROXY=%s 时直连', async (noProxy) => {
    const result = await route(host, open, noProxy)
    expect(result.directHits).toBe(1)
    expect(result.connects).toEqual([])
  })

  it('NO_PROXY 精确匹配目标主机时直连', async () => {
    const result = await route(host, open, host)
    expect(result.directHits).toBe(1)
    expect(result.connects).toEqual([])
  })

  it('没有代理时直连', async () => {
    const result = await route(host, open, '', false)
    expect(result.directHits).toBe(1)
    expect(result.connects).toEqual([])
  })

  it.each([
    ['malformed', 'http://test-user:test-password@['],
    ['unsupported protocol', 'ftp://test-user:test-password@proxy.example:8080'],
  ])('%s 的含凭据代理配置只返回脱敏错误', async (_kind, proxy) => {
    clearProxyEnv()
    vi.stubEnv('HTTPS_PROXY', proxy)
    const stream = open()
    const agent = captured.options.at(-1)?.wsOptions?.agent
    try {
      expect(agent).toBeDefined()
      const error = await new Promise<Error>((resolve, reject) => {
        const req = request({
          hostname: host,
          path: '/ws/v5/public',
          agent,
          lookup: (_hostname, _options, callback) => callback(new Error('unexpected DNS lookup'), '', 4),
        })
        req.setTimeout(2000, () => req.destroy(new Error('request timeout')))
        req.on('error', resolve)
        req.on('response', () => reject(new Error('unexpected response')))
        req.end()
      })
      expect(error.message).toBe('Invalid proxy configuration')
      expect(error.message).not.toContain('test-user')
      expect(error.message).not.toContain('test-password')
    } finally {
      stream.close()
      agent?.destroy()
    }
  })

  it('自定义 wsUrl 保持直连，即使配置了代理', () => {
    clearProxyEnv()
    vi.stubEnv('HTTPS_PROXY', 'http://127.0.0.1:9999')
    const stream = open('ws://127.0.0.1:1234/ws')
    try {
      expect(captured.options.at(-1)?.wsUrl).toBe('ws://127.0.0.1:1234/ws')
      expect(captured.options.at(-1)?.wsOptions?.agent).toBeUndefined()
    } finally {
      stream.close()
    }
  })
})
