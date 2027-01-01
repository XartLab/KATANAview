// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { FAKE_CREDENTIALS } from '../../../dev/fake-okx-account.ts'
import { startFakeOkx, type FakeOkx } from '../../../dev/fake-okx.ts'
import { until } from '../../../dev/okx-rig.ts'
import { createOkxPrivateStream, createRedactingLogger, type OkxPrivateStream } from './stream.ts'
import type { OkxPrivatePush } from './types.ts'

// 私有 WebSocket 对着带登录验签的假 OKX：登录对了订上三个频道、推送到手；密钥错了拿到「被拒」；日志里没有密钥。

let fake: FakeOkx | null = null
let streams: OkxPrivateStream[] = []
afterEach(async () => {
  for (const stream of streams) stream.close()
  streams = []
  await fake?.close()
  fake = null
})

async function connect(credentials = FAKE_CREDENTIALS) {
  fake ??= await startFakeOkx()
  const logs: string[] = []
  const pushes: OkxPrivatePush[] = []
  const links: string[] = []
  const stream = createOkxPrivateStream({
    credentials,
    wsUrl: fake.wsUrl,
    reconnectMs: 20,
    log: (message) => logs.push(message),
  })
  streams.push(stream)
  stream.onLink((state) => links.push(state))
  stream.start((push) => pushes.push(push))
  return { fake, stream, logs, pushes, links }
}

describe('私有 WebSocket', () => {
  it('登录通过、六个频道都订上才算 up；account 与 positions 订上先推一次全量；之后的变化推进来', async () => {
    const { fake: okx, pushes, links } = await connect()
    okx.account.setPosition({ posId: 'P1', instId: 'BTC-USDT-SWAP', pos: '1' }, { push: false })
    await until(() => links.includes('up'), '六个频道订上')
    expect(okx.account.counts).toMatchObject({ loginOk: 2, loginRejected: 0 })
    expect(okx.subscriptions.map((item) => item.channel).sort()).toEqual([
      'account',
      'algo-advance',
      'balance_and_position',
      'orders',
      'orders-algo',
      'positions',
    ])
    expect(pushes.some((item) => item.kind === 'balance')).toBe(true)

    okx.account.placeOrder({ ordId: 'O1', instId: 'BTC-USDT' })
    await until(() => pushes.some((item) => item.kind === 'orders'), '委托推送')
    const order = pushes.find((item) => item.kind === 'orders')
    expect(order?.kind === 'orders' && order.data[0]).toMatchObject({ ordId: 'O1', state: 'live' })

    okx.account.pushBalanceAndPosition('filled')
    okx.account.pushBalanceAndPosition('deposit')
    okx.account.pushBalanceAndPosition('transfer')
    okx.account.pushBalanceAndPosition('withdraw')
    okx.account.pushBalanceAndPosition('funding_fee')
    await until(() => pushes.some((item) => item.kind === 'funding'), '资金费事件推送')
    const fundingPushes = pushes.filter((item) => item.kind === 'funding')
    expect(fundingPushes).toHaveLength(1)
    expect(fundingPushes[0]?.kind === 'funding' && fundingPushes[0].data[0]).toMatchObject({
      eventType: 'funding_fee',
    })
    const transferPushes = pushes.filter((item) => item.kind === 'transfer')
    expect(transferPushes.map((item) => item.kind === 'transfer' && item.data[0]?.eventType)).toEqual([
      'deposit',
      'transfer',
      'withdraw',
    ])
  })

  it('断线后 okx-api 重连、重新登录、重订，link 经历 down → up', async () => {
    const { fake: okx, links } = await connect()
    await until(() => links.includes('up'), '订上')
    const logins = okx.logins()
    okx.dropSockets()
    await until(() => links.includes('down'), '掉线')
    await until(() => okx.logins() > logins && links.at(-1) === 'up', '重新登录并订上')
  })

  // orders-algo 走 business 那条连接，另外三个频道走 private：两条连接各断各的。只断 business 时 private 上的订阅还在，
  // 只等 business 重连、重订 orders-algo 就该回到 up。两条一起断时，后到的那条 close 不能清掉先重连上那条已经订上的频道
  // （CI 上偶发「等不到：重新登录并订上」，#1754）。
  it('只断 orders-algo 那条连接：link down → up，另一条连接上的订阅不用重订', async () => {
    const { fake: okx, links } = await connect()
    await until(() => links.includes('up'), '订上')
    expect(okx.sockets()).toBe(2)
    const before = okx.subscriptions.length
    okx.dropSockets('orders-algo')
    await until(() => links.includes('down'), '掉线')
    await until(() => links.at(-1) === 'up', '重订 orders-algo 后回到 up')
    expect(
      okx.subscriptions
        .slice(before)
        .map((item) => item.channel)
        .sort(),
    ).toEqual(['algo-advance', 'orders-algo'])
  })

  for (const [label, patch, code] of [
    ['API Key 不对', { apiKey: 'WRONGKEY-aaaa-bbbb-cccc-0123456789' }, '60005'],
    ['口令不对', { passphrase: 'Wrong-Pass-1' }, '60024'],
    ['Secret 不对（签名对不上）', { apiSecret: 'WRONGSECRET0123456789ABCDEF012345' }, '60022'],
  ] as const) {
    it(`${label}：收到被拒（${code}），日志里没有密钥`, async () => {
      const credentials = { ...FAKE_CREDENTIALS, ...patch }
      const { fake: okx, pushes, logs } = await connect(credentials)
      await until(() => pushes.some((item) => item.kind === 'rejected'), '被拒')
      const rejected = pushes.find((item) => item.kind === 'rejected')
      expect(rejected).toMatchObject({ kind: 'rejected', code })
      expect(okx.account.counts.loginOk).toBe(0)
      const everything = JSON.stringify([pushes, logs])
      for (const secret of Object.values(credentials)) expect(everything).not.toContain(secret)
    })
  }

  it('okx-api 的日志只收文字、先脱敏：它认证失败时会把 apiKey 写进日志，附带的对象里还有登录请求', () => {
    const logged: string[] = []
    const logger = createRedactingLogger((message) => logged.push(message), FAKE_CREDENTIALS)
    // okx-api@3.2.6 websocket-client.js 在认证失败时写的原话（2026-10-20 读源码）
    const error = new Error(`boom ${FAKE_CREDENTIALS.apiSecret}`)
    const loud = logger.error as (message: unknown, extra?: unknown) => void
    loud(`Account with key ${FAKE_CREDENTIALS.apiKey} could not be authenticated: ${error}`, {
      request: { args: [{ apiKey: FAKE_CREDENTIALS.apiKey, passphrase: FAKE_CREDENTIALS.passphrase, sign: 'xyz' }] },
    })
    loud(error)
    logger.info()
    logger.trace()
    expect(logged).toHaveLength(2)
    expect(logged[0]).toContain('could not be authenticated')
    for (const secret of Object.values(FAKE_CREDENTIALS)) expect(JSON.stringify(logged)).not.toContain(secret)
    expect(JSON.stringify(logged)).not.toContain('sign')
  })

  it('只订不发：假 OKX 收到的消息只有登录和订阅', async () => {
    const { fake: okx, links } = await connect()
    await until(() => links.includes('up'), '订上')
    expect(okx.subscriptions.every((item) => item.op === 'subscribe')).toBe(true)
  })
})
