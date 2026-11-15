// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createServer as createHttpServer, type Server } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import * as tls from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createNetwork } from '../network/network.ts'
import { createOkxPrivateRest } from '../exchanges/okx/account/rest.ts'
import { createOkxRest } from '../exchanges/okx/rest.ts'
import { createOkxPrivateStream } from '../exchanges/okx/account/stream.ts'
import type { OkxPrivatePush } from '../exchanges/okx/account/types.ts'
import { createOkxStream } from '../exchanges/okx/stream.ts'
import type { OkxPush } from '../exchanges/okx/types.ts'
import { FAKE_CREDENTIALS } from './fake-okx-account.ts'
import { startFakeOkx } from './fake-okx.ts'
import { until } from './okx-rig.ts'

// 只信任测试证书，不关闭证书验证；代理仅转发至本机假服务，不连接请求的外部主机。
const key = readFileSync(new URL('./test-certs/okx-proxy-key.pem', import.meta.url))
const cert = readFileSync(new URL('./test-certs/okx-proxy-cert.pem', import.meta.url))
const tlsRoots = tls.getCACertificates('default')
let cleanup: (() => Promise<void>) | undefined

afterEach(async () => {
  await cleanup?.()
  cleanup = undefined
  tls.setDefaultCACertificates(tlsRoots)
  vi.unstubAllEnvs()
})

async function rig(expectedHost: string) {
  const fake = await startFakeOkx()
  const connects: string[] = []
  const paths: string[] = []
  const sockets = new Set<Duplex>()
  const track = (socket: Duplex) => {
    sockets.add(socket)
    // 测试收尾时对端已经走了，往里写会 EPIPE：不当成测试的失败。
    socket.on('error', () => {})
    socket.on('close', () => sockets.delete(socket))
  }
  const targetPort = Number(new URL(fake.wsUrl).port)
  const server = tls.createServer({ key, cert }, (socket) => {
    track(socket)
    socket.once('data', (data) => {
      paths.push(data.toString().split('\r\n', 1)[0] ?? '')
    })
    const upstream = connect(targetPort, '127.0.0.1')
    track(upstream)
    socket.pipe(upstream).pipe(socket)
  })
  const proxies: Server[] = []
  /** 起一个 CONNECT 代理，把每个 CONNECT 的目标记进 log；回它的端口。 */
  const startProxy = async (log: string[]) => {
    const proxy = createHttpServer()
    proxy.on('connect', (req, socket, head) => {
      log.push(req.url ?? '')
      track(socket)
      if (req.url !== `${expectedHost}:443`) {
        socket.destroy()
        return
      }
      const tunnel = connect((server.address() as AddressInfo).port, '127.0.0.1', () => {
        socket.write('HTTP/1.1 200 Connection Established\r\n\r\n')
        if (head.length) tunnel.write(head)
        socket.pipe(tunnel).pipe(socket)
      })
      track(tunnel)
    })
    proxies.push(proxy)
    await new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve))
    return (proxy.address() as AddressInfo).port
  }
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const firstPort = await startProxy(connects)
  for (const name of [
    'HTTPS_PROXY',
    'https_proxy',
    'HTTP_PROXY',
    'http_proxy',
    'ALL_PROXY',
    'all_proxy',
    'NO_PROXY',
    'no_proxy',
  ])
    vi.stubEnv(name, '')
  tls.setDefaultCACertificates([...tlsRoots, cert.toString()])
  cleanup = async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([
      ...proxies.map((proxy) => new Promise<void>((resolve) => proxy.close(() => resolve()))),
      new Promise<void>((resolve) => server.close(() => resolve())),
      fake.close(),
    ])
  }
  const network = createNetwork()
  const through = (port: number) =>
    network.update({ mode: 'custom', custom: { type: 'http', host: '127.0.0.1', port } })
  through(firstPort)
  return { fake, connects, paths, network, startProxy, through }
}

describe('真实 OKX 客户端经本地 CONNECT 代理（设置里选自定义）', () => {
  it('REST 经同一个代理', async () => {
    const { connects, network } = await rig('www.okx.com')
    const rest = createOkxRest({ network, rateLimit: false })
    expect((await rest.instruments('SPOT')).length).toBeGreaterThan(0)
    const account = createOkxPrivateRest({ credentials: FAKE_CREDENTIALS, env: 'demo', network })
    expect((await account.balance()).length).toBeGreaterThan(0)
    expect(connects).toEqual(['www.okx.com:443', 'www.okx.com:443'])
  })

  it('改了代理，已经连着的公网连接断开重连，改走新代理', async () => {
    const { fake, connects, network, startProxy, through } = await rig('ws.okx.com')
    const stream = createOkxStream({ log: () => {}, network, reconnectMs: 20 })
    const links: string[] = []
    try {
      stream.onLink((state) => links.push(state))
      stream.subscribe({ channel: 'tickers', instId: 'BTC-USDT' }, () => {})
      await until(() => links.includes('up'), '第一次连上')
      expect(connects).toEqual(['ws.okx.com:443'])
      const second: string[] = []
      through(await startProxy(second))
      await until(() => second.length === 1, '换代理后重连')
      await until(() => links.filter((state) => state === 'up').length === 2, '重连后再次连上')
      expect(connects).toEqual(['ws.okx.com:443'])
      expect(second).toEqual(['ws.okx.com:443'])
      await until(() => fake.subscriptions.filter((item) => item.op === 'subscribe').length === 2, '重连后重新订阅')
    } finally {
      stream.close()
    }
  })

  it('旧代理接了连接却不回话（握手卡住）：换代理以后不等它，直接重连改走新代理', async () => {
    const { fake, network, startProxy, through } = await rig('ws.okx.com')
    const hung: string[] = []
    const stuck = createHttpServer()
    const held = new Set<Duplex>()
    stuck.on('connect', (req, socket) => {
      hung.push(req.url ?? '')
      socket.on('error', () => {})
      held.add(socket)
    })
    await new Promise<void>((resolve) => stuck.listen(0, '127.0.0.1', resolve))
    through((stuck.address() as AddressInfo).port)
    const stream = createOkxStream({ log: () => {}, network, reconnectMs: 20 })
    const links: string[] = []
    try {
      stream.onLink((state) => links.push(state))
      stream.subscribe({ channel: 'tickers', instId: 'BTC-USDT' }, () => {})
      await until(() => hung.length === 1, '连到卡住的代理')
      expect(links).toEqual([])
      const second: string[] = []
      through(await startProxy(second))
      await until(() => links.includes('up'), '换代理后连上')
      expect(second).toEqual(['ws.okx.com:443'])
      await until(() => fake.subscriptions.filter((item) => item.op === 'subscribe').length === 1, '重新订阅')
    } finally {
      stream.close()
      for (const socket of held) socket.destroy()
      await new Promise<void>((resolve) => stuck.close(() => resolve()))
    }
  })

  it('公网行情订阅和推送经过代理', async () => {
    const { fake, connects, paths, network } = await rig('ws.okx.com')
    const pushes: OkxPush[] = []
    const stream = createOkxStream({ log: () => {}, network })
    try {
      stream.subscribe({ channel: 'tickers', instId: 'BTC-USDT' }, (push) => pushes.push(push))
      await until(() => fake.subscriptions.length === 1, '公网订阅')
      expect(connects).toEqual(['ws.okx.com:443'])
      expect(paths).toEqual(['GET /ws/v5/public HTTP/1.1'])
      expect(fake.subscriptions).toEqual([{ op: 'subscribe', channel: 'tickers', instId: 'BTC-USDT' }])
      expect(fake.push('tickers', 'BTC-USDT', { data: [{ last: '123' }] })).toBe(1)
      await until(() => pushes.length === 1, '行情推送')
      expect(pushes[0]).toMatchObject({ kind: 'data', data: [{ last: '123' }] })
    } finally {
      stream.close()
    }
  })

  it('模拟盘私有连接经代理登录并订阅四个频道', async () => {
    const { fake, connects, paths, network } = await rig('wspap.okx.com')
    const pushes: OkxPrivatePush[] = []
    const links: string[] = []
    const stream = createOkxPrivateStream({ credentials: FAKE_CREDENTIALS, log: () => {}, network })
    try {
      stream.onLink((state) => links.push(state))
      stream.start((push) => pushes.push(push))
      await until(() => links.includes('up'), '私有频道订阅')
      // 两条连接都经代理：private 一条；orders-algo 只在 business 端点上，okx-api 另开一条（#1702，okx-api 的 BUSINESS_CHANNELS）
      expect(connects).toEqual(['wspap.okx.com:443', 'wspap.okx.com:443'])
      expect([...paths].sort()).toEqual(['GET /ws/v5/business?brokerId=9999 HTTP/1.1', 'GET /ws/v5/private HTTP/1.1'])
      expect(fake.account.counts.loginOk).toBe(2)
      expect(fake.subscriptions.map((item) => item.channel).sort()).toEqual([
        'account',
        'orders',
        'orders-algo',
        'positions',
      ])
      fake.account.placeOrder({ ordId: 'O1', instId: 'BTC-USDT' })
      await until(() => pushes.some((push) => push.kind === 'orders'), '委托推送')
      expect(pushes.find((push) => push.kind === 'orders')).toMatchObject({ kind: 'orders', data: [{ ordId: 'O1' }] })
    } finally {
      stream.close()
    }
  })
})
