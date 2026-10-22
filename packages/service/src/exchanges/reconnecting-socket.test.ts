// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { createFakeBinance, type FakeBinance } from '../dev/fake-binance.ts'
import { createReconnectingSocket, type CloseInfo, type ReconnectingSocket } from './reconnecting-socket.ts'
import { until, wait } from '../dev/binance-test-support.ts'

// 重连的行为都对着假交易所（真的 WebSocket，本机）验证：断线重连、退避、谁关的、心跳、握手被拒。

let fake: FakeBinance
let socket: ReconnectingSocket | undefined
afterEach(async () => {
  socket?.stop()
  socket = undefined
  await fake.close()
})

async function setup(overrides: Partial<Parameters<typeof createReconnectingSocket>[0]> = {}) {
  fake = await createFakeBinance()
  const opens: boolean[] = []
  const closes: CloseInfo[] = []
  const messages: string[] = []
  socket = createReconnectingSocket(
    {
      url: () => `${fake.endpoints.spot.ws}/stream?streams=btcusdt@aggTrade`,
      backoff: { baseMs: 20, maxMs: 80, random: () => 1 },
      idleMs: 5000,
      stableMs: 5000,
      ...overrides,
    },
    {
      open: (reconnected) => opens.push(reconnected),
      message: (text) => messages.push(text),
      close: (info) => closes.push(info),
    },
  )
  return { opens, closes, messages }
}

describe('会重连的连接', () => {
  it('服务器断了就重连，第二次连上告诉上层「这是重连」', async () => {
    const seen = await setup()
    socket!.start()
    await until(() => seen.opens.length === 1)
    expect(seen.opens).toEqual([false])
    fake.dropAll()
    await until(() => seen.opens.length === 2, '没有重连')
    expect(seen.opens).toEqual([false, true])
    expect(seen.closes[0].retryInMs).toBeGreaterThan(0)
  })

  it('收到的文本交给上层', async () => {
    const seen = await setup()
    socket!.start()
    await until(() => fake.sockets('spot').length === 1)
    fake.sockets('spot')[0].push('btcusdt@aggTrade', { a: 1 })
    await until(() => seen.messages.length === 1)
    expect(JSON.parse(seen.messages[0])).toEqual({ stream: 'btcusdt@aggTrade', data: { a: 1 } })
  })

  it('连着断，间隔按退避翻倍直到封顶；连上撑过稳定时间以后归零', async () => {
    fake = await createFakeBinance()
    fake.refuseUpgrades(503)
    const closes: CloseInfo[] = []
    socket = createReconnectingSocket(
      {
        url: () => `${fake.endpoints.spot.ws}/stream?streams=x`,
        backoff: { baseMs: 20, maxMs: 80, random: () => 1 },
        idleMs: 5000,
        stableMs: 60,
      },
      { open() {}, message() {}, close: (info) => closes.push(info) },
    )
    socket.start()
    await until(() => closes.length >= 5)
    expect(closes.slice(0, 5).map((info) => info.retryInMs)).toEqual([20, 40, 80, 80, 80])
    // 放行，连上并撑过稳定时间，再被断：下一次从最短间隔开始。
    fake.refuseUpgrades(null)
    await until(() => fake.sockets('spot').length === 1)
    await wait(120)
    const before = closes.length
    fake.dropAll()
    await until(() => closes.length > before)
    expect(closes[before].retryInMs).toBe(20)
  })

  it('调用方 stop() 以后不再重连，也不再通知上层', async () => {
    const seen = await setup()
    socket!.start()
    await until(() => seen.opens.length === 1)
    socket!.stop()
    await wait(150)
    expect(seen.opens).toHaveLength(1)
    expect(seen.closes).toHaveLength(0)
    expect(fake.history('spot')).toHaveLength(1)
  })

  it('url() 返回 null（现在没有要订的）就不连', async () => {
    const seen = await setup({ url: () => null })
    socket!.start()
    await wait(100)
    expect(seen.opens).toHaveLength(0)
    expect(fake.history('spot')).toHaveLength(0)
  })

  it('半开的连接：太久没收到任何东西就当死了，断开重连', async () => {
    const seen = await setup({ idleMs: 120, checkMs: 20 })
    socket!.start()
    await until(() => seen.opens.length === 1)
    await until(() => seen.opens.length === 2, '看门狗没有触发重连', 3000)
    expect(seen.opens).toEqual([false, true])
  })

  it('收到消息就是活着：持续有消息的连接不会被看门狗断', async () => {
    const seen = await setup({ idleMs: 150, checkMs: 20 })
    socket!.start()
    await until(() => fake.sockets('spot').length === 1)
    const conn = fake.sockets('spot')[0]
    for (let i = 0; i < 8; i += 1) {
      conn.push('btcusdt@aggTrade', { a: i })
      await wait(50)
    }
    expect(seen.opens).toEqual([false])
  })

  it('握手被 429 拒绝：至少等 Retry-After，不顶着重连', async () => {
    const seen = await setup()
    fake.refuseUpgrades(429, { 'Retry-After': '1' })
    socket!.start()
    await until(() => seen.closes.length === 1)
    expect(seen.closes[0]).toMatchObject({ status: 429, code: 1006 })
    expect(seen.closes[0].retryInMs).toBeGreaterThanOrEqual(1000)
    await wait(300)
    expect(fake.requests).toHaveLength(0)
    expect(seen.opens).toHaveLength(0)
  })

  it('握手被 451 拒绝：照退避慢慢试，并把状态报给上层（让面板能说「地区限制」）', async () => {
    const seen = await setup()
    fake.refuseUpgrades(451)
    socket!.start()
    await until(() => seen.closes.length >= 2)
    expect(seen.closes[0]).toMatchObject({ status: 451 })
    expect(seen.closes[0].retryInMs).toBeLessThan(1000)
  })

  it('restart() 马上断开重连，不等退避', async () => {
    const seen = await setup({ backoff: { baseMs: 5000, maxMs: 5000, random: () => 1 } })
    socket!.start()
    await until(() => seen.opens.length === 1)
    socket!.restart()
    await until(() => seen.opens.length === 2, '没有马上重连', 1500)
    expect(seen.closes[0].retryInMs).toBe(0)
  })
})
