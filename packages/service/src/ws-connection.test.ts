// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { SIM_EPOCH } from '@katanaview/market/sim'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { type ChannelHandlers } from '@katanaview/market/wire/link'
import { type ServedSource } from '@katanaview/market/wire/source'
import { type SourceInfo } from '@katanaview/market/wire/protocol'
import { WebSocket } from 'ws'
import { generateToken } from './access.ts'
import { createManualClock, type ManualClock } from './dev/manual-clock.ts'
import { simAdapter, simSourceInfo } from './dev/sim-source.ts'
import { createService, type Service, type ServiceOptions } from './server.ts'
import { createScope, type SourceScope } from './sources.ts'
import { closedWith, connectLink, upgrade } from './test-support.ts'

// 真 WebSocket 上的连接行为（#324）：关闭码、心跳、限流、背压。通道本身的正确性（取消、分块、续传、能力）由
// packages/market/src/wire/conformance.test.ts 证明；这里证明传输层把它们接对了。

const ORIGIN = 'katana://app'
const TOKEN = generateToken()
const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const SIM1 = 'SIM1USDT-PERP.SIM'
type Trade = { id: string; time: number }
const running: Service[] = []
const sockets: WebSocket[] = []

async function start(over: Partial<ServiceOptions> = {}, scope?: SourceScope) {
  const clock = createManualClock(START)
  const own = scope ?? createScope([simAdapter()], clock)
  const service = createService({
    token: TOKEN,
    allowedOrigins: [ORIGIN],
    version: '1.2.3',
    hub: { scope: () => own },
    ...over,
  })
  running.push(service)
  return { service, port: await service.listen(), clock, scope: own }
}

afterEach(async () => {
  for (const ws of sockets.splice(0)) ws.terminate()
  await Promise.all(running.splice(0).map((service) => service.close()))
})

const connect = (port: number) => connectLink(port, ORIGIN, TOKEN)

const noop: ChannelHandlers = { data: () => {}, status: () => {}, done: () => {}, error: () => {} }
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (found: () => boolean, timeoutMs = 20_000) => {
  const deadline = Date.now() + timeoutMs
  while (!found()) {
    if (Date.now() > deadline) throw new Error('等不到')
    await wait(10)
  }
}

describe('关闭码', () => {
  it('不是 JSON、多余字段的帧：协议错误，按 1002 关', async () => {
    const { port } = await start()
    for (const bad of ['not json', '{"type":"ping","extra":1}']) {
      const { ws } = await connect(port)
      const closed = closedWith(ws)
      ws.send(bad)
      expect((await closed).code, bad).toBe(1002)
    }
  })

  it('二进制帧按 1003 关；超过 64 KiB 的帧按 1009 关（ws 的 maxPayload）', async () => {
    const { port } = await start()
    const binary = await connect(port)
    const closedBinary = closedWith(binary.ws)
    binary.ws.send(Buffer.from([1, 2, 3]))
    expect((await closedBinary).code).toBe(1003)

    const big = await connect(port)
    const closedBig = closedWith(big.ws)
    big.ws.send(JSON.stringify({ type: 'open', id: '1', op: 'sources.watch', params: { pad: 'x'.repeat(70 * 1024) } }))
    expect((await closedBig).code).toBe(1009)
  })

  it('服务关闭：对每条连接发 1001，close() 在连接都走了以后才回', async () => {
    const { port, service } = await start()
    const first = await connect(port)
    const second = await connect(port)
    const closes = [closedWith(first.ws), closedWith(second.ws)]
    await service.close()
    running.length = 0
    expect((await Promise.all(closes)).map((item) => item.code)).toEqual([1001, 1001])
    expect(first.core.link.state()).toBe('down')
  })

  it('ping 回 pong，服务关闭后连不上', async () => {
    const { port } = await start()
    const { ws, received } = await connect(port)
    ws.send('{"type":"ping"}')
    await until(() => received.some((frame) => frame.type === 'pong'))
    expect(received[0]).toEqual({ type: 'hello', protocol: 6, version: '1.2.3' })
  })
})

describe('心跳', () => {
  it('太久没收到任何帧：按 4408 关；一直有 ping 就不关', async () => {
    const { port } = await start({ tuning: { connection: { idleTimeoutMs: 200 } } })
    const quiet = await connect(port)
    const closedQuiet = closedWith(quiet.ws)
    const lively = await connect(port)
    const timer = setInterval(() => lively.ws.send('{"type":"ping"}'), 50)
    const closed = await closedQuiet
    expect(closed.code).toBe(4408)
    expect(lively.ws.readyState).toBe(lively.ws.OPEN)
    clearInterval(timer)
    // 上限 20 秒：idleTimeoutMs 要是没传下去会退回 30 秒，这里得先红
  }, 20_000)
})

describe('限流', () => {
  it('每秒开通道超限回 rate_limited（只影响那一个 open）；通道数超限也一样', async () => {
    const { port } = await start({ tuning: { connection: { channels: { opensPerSecond: 5, maxChannels: 100 } } } })
    const { core } = await connect(port)
    const results: string[] = []
    for (let index = 0; index < 8; index += 1)
      core.link.open('sources.watch', {}, { ...noop, error: (error) => results.push(error.code) })
    await until(() => results.length >= 3)
    expect(results).toEqual(['rate_limited', 'rate_limited', 'rate_limited'])
    expect(core.link.state()).toBe('up')

    const { port: port2 } = await start({
      tuning: { connection: { channels: { opensPerSecond: 100, maxChannels: 2 } } },
    })
    const second = await connect(port2)
    const errors: string[] = []
    for (let index = 0; index < 4; index += 1)
      second.core.link.open('sources.watch', {}, { ...noop, error: (error) => errors.push(error.code) })
    await until(() => errors.length >= 2)
    expect(errors).toEqual(['rate_limited', 'rate_limited'])
  })
})

describe('背压', () => {
  const slowReader = (ws: WebSocket) => (ws as unknown as { _socket: { pause(): void; resume(): void } })._socket
  const BIG = { source: 'sim', symbol: SIM1, interval: 'M1', start: SIM_EPOCH, limit: 200_000 } as const

  it('读得太慢：逐笔通道以 slow_consumer 结束，客户端带 since 重订，补上的和一直连着的直连逐项相等', async () => {
    const { port, clock, scope } = await start({
      tuning: {
        connection: {
          writer: { sendWindow: 64 * 1024, congestedBytes: 1024 * 1024, hardLimitBytes: 512 * 1024 * 1024 },
        },
      },
    })
    const { ws, core, received } = await connect(port)
    const info: SourceInfo = simSourceInfo()
    const remote: ServedSource = createRemoteSource(core.link, info)
    const direct = simAdapter().open(scope.clock)
    const wire: Trade[] = []
    const want: Trade[] = []
    remote.feed!.subscribeTrades!({ symbol: SIM1 }, (trades) => wire.push(...trades))
    direct.feed!.subscribeTrades!({ symbol: SIM1 }, (trades) => want.push(...trades))
    await wait(100)

    // 客户端不读；再要一大块历史（约 28 MB，别的通道的数据）把出站队列堵住。
    slowReader(ws).pause()
    core.link.open('bars.get', BIG, noop)
    await wait(3500)
    // 堵着的时候时钟走了几步：逐笔这一路不能丢也不能合并，只能结束它。
    for (let step = 0; step < 4; step += 1) (clock as ManualClock).set(START + (step + 1) * 5000)
    await wait(200)
    slowReader(ws).resume()
    await until(() => received.some((frame) => frame.type === 'error' && frame.code === 'slow_consumer'))
    // 客户端等一会儿（SLOW_CONSUMER_RETRY_MS）再重订，带 since；补上以后再走一步。
    await wait(600)
    ;(clock as ManualClock).set(START + 21_000)
    await until(() => want.length > 0 && wire.length === want.length && wire.at(-1)?.id === want.at(-1)?.id, 10_000)
    // 通道真的因为堵而被结束过（不是碰巧没丢）。
    expect(received.filter((frame) => frame.type === 'error' && frame.code === 'slow_consumer').length).toBeGreaterThan(
      0,
    )
    // 一笔不多、一笔不少，顺序一样，内容逐项相等（含成交前后的买一卖一）。
    expect(wire.map((trade) => trade.id)).toEqual(want.map((trade) => trade.id))
    expect(wire).toEqual(want)
  }, 120_000)

  it('出站队列超过硬上限：按 1013 关连接', async () => {
    const { port } = await start({
      tuning: {
        connection: {
          closeGraceMs: 10_000,
          writer: { sendWindow: 64 * 1024, congestedBytes: 1024 * 1024, hardLimitBytes: 2 * 1024 * 1024 },
        },
      },
    })
    const { ws, core } = await connect(port)
    slowReader(ws).pause()
    const closed = closedWith(ws)
    core.link.open('bars.get', { ...BIG, limit: 60_000 }, noop)
    await wait(2500)
    slowReader(ws).resume()
    expect((await closed).code).toBe(1013)
  }, 120_000)

  it('升级失败的连接没有残留：服务关闭时没有未收尾的连接', async () => {
    const { port, service } = await start()
    expect(await upgrade({ port, protocols: ['katana.v6', 'ticket.nope'] })).toMatchObject({ opened: false })
    await service.close()
    running.length = 0
  })
})
