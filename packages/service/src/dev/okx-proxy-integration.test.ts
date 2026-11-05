// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import { createServer as createHttpServer } from 'node:http'
import { connect, type AddressInfo } from 'node:net'
import type { Duplex } from 'node:stream'
import * as tls from 'node:tls'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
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
  const proxy = createHttpServer()
  proxy.on('connect', (req, socket, head) => {
    connects.push(req.url ?? '')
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
  await Promise.all([
    new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve)),
    new Promise<void>((resolve) => proxy.listen(0, '127.0.0.1', resolve)),
  ])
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
  vi.stubEnv('HTTPS_PROXY', `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`)
  tls.setDefaultCACertificates([...tlsRoots, cert.toString()])
  cleanup = async () => {
    for (const socket of sockets) socket.destroy()
    await Promise.all([
      new Promise<void>((resolve) => proxy.close(() => resolve())),
      new Promise<void>((resolve) => server.close(() => resolve())),
      fake.close(),
    ])
  }
  return { fake, connects, paths }
}

describe('真实 OKX WebSocket 客户端经本地 CONNECT 代理', () => {
  it('公网行情订阅和推送经过代理', async () => {
    const { fake, connects, paths } = await rig('ws.okx.com')
    const pushes: OkxPush[] = []
    const stream = createOkxStream({ log: () => {} })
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

  it('模拟盘私有连接经代理登录并订阅三个频道', async () => {
    const { fake, connects, paths } = await rig('wspap.okx.com')
    const pushes: OkxPrivatePush[] = []
    const links: string[] = []
    const stream = createOkxPrivateStream({ credentials: FAKE_CREDENTIALS, log: () => {} })
    try {
      stream.onLink((state) => links.push(state))
      stream.start((push) => pushes.push(push))
      await until(() => links.includes('up'), '私有频道订阅')
      expect(connects).toEqual(['wspap.okx.com:443'])
      expect(paths).toEqual(['GET /ws/v5/private HTTP/1.1'])
      expect(fake.account.counts.loginOk).toBe(1)
      expect(fake.subscriptions.map((item) => item.channel).sort()).toEqual(['account', 'orders', 'positions'])
      fake.account.placeOrder({ ordId: 'O1', instId: 'BTC-USDT' })
      await until(() => pushes.some((push) => push.kind === 'orders'), '委托推送')
      expect(pushes.find((push) => push.kind === 'orders')).toMatchObject({ kind: 'orders', data: [{ ordId: 'O1' }] })
    } finally {
      stream.close()
    }
  })
})
