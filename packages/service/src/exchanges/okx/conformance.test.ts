// SPDX-License-Identifier: AGPL-3.0-only
import type { DepthUpdate } from '@katanaview/market/wire/datafeed'
import { createChannelServer } from '@katanaview/market/wire/serve'
import { createMemoryTransport } from '@katanaview/market/wire/memory-link'
import { createRemoteSource } from '@katanaview/market/wire/remote'
import { WireError } from '@katanaview/market/wire/protocol'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { fakeBarTime } from '../../dev/fake-okx-data.ts'
import { BTC, BTC_PERP, clock, collect, createRig, signal, until, type Rig } from '../../dev/okx-rig.ts'
import { createScope } from '../../sources.ts'

// 一致性（线上约定 #324 的测试套路，换成 OKX 数据源）：同一组请求分别打在直连的 OKX 数据源和经线路（服务 → 文本帧 → 前端一侧）的数据源上，
// 要求逐项相等；能力声明里没有的东西，前端一侧的对象上就没有对应方法，服务一侧回 unsupported 并带原因。

let rig: Rig
let transport: ReturnType<typeof createMemoryTransport>
let remote: ReturnType<typeof createRemoteSource>

beforeEach(async () => {
  rig = await createRig()
  const scope = createScope([rig.adapter], clock)
  transport = createMemoryTransport((io) =>
    createChannelServer({
      version: 'test',
      clock,
      replays: scope.replays,
      sources: scope.sources,
      resolve: (id, at) => scope.resolve(id, at),
      ...io,
    }),
  )
  transport.connect()
  remote = createRemoteSource(transport.link, rig.adapter.info())
})
afterEach(async () => {
  await rig.close()
})

const MINUTE = 60_000

describe('OKX 数据源的一致性', () => {
  it('品种目录与 24 小时行情（Map 走线路写成数组再还原）和直连相等', async () => {
    const got = await remote.directory!()
    const want = await rig.source.directory!()
    expect(want.instruments.length).toBeGreaterThan(0)
    expect(got.instruments).toEqual(want.instruments)
    expect(got.quotes).toEqual(want.quotes)
  })

  it('K 线：默认、按时间段、不限条数、合成周期都和直连相等', async () => {
    for (const request of [
      { symbol: BTC, interval: 'M1', limit: 50 },
      { symbol: BTC_PERP, interval: 'M1', limit: 700 },
      { symbol: BTC, interval: 'M1', start: fakeBarTime(20, MINUTE), end: fakeBarTime(10, MINUTE), limit: Infinity },
      { symbol: BTC, interval: 'D', limit: 5 },
      { symbol: BTC, interval: 'M10', limit: 8 },
    ]) {
      const [got, want] = await Promise.all([
        remote.feed!.getBars({ ...request, signal: signal() }),
        rig.source.feed!.getBars({ ...request, signal: signal() }),
      ])
      expect(want.length).toBeGreaterThan(0)
      expect(got).toEqual(want)
    }
  })

  it('逐笔（含翻页的）和直连相等', async () => {
    const request = { symbol: BTC_PERP, limit: 720, signal: signal() }
    const want = await rig.source.feed!.getTrades!(request)
    expect(want).toHaveLength(720)
    expect(await remote.feed!.getTrades!(request)).toEqual(want)
  })

  it('订单簿：先整本再增量，经线路收到的和直连逐条相等', async () => {
    rig.fake.setBook(
      'BTC-USDT',
      [
        ['60000.0', '1.5'],
        ['59999.9', '2'],
      ],
      [['60000.1', '0.5']],
    )
    const direct = collect<DepthUpdate>()
    const wire = collect<DepthUpdate>()
    const stopDirect = rig.source.feed!.subscribeDepth!({ symbol: BTC }, direct.push, direct.status)
    await until(() => direct.items.length === 1, '直连收到整本')
    // 后来的一路订上以后，两路一起重订拿新的整本（OKX 的整本只发给订阅那一刻的订阅）。
    const stopWire = remote.feed!.subscribeDepth!({ symbol: BTC }, wire.push, wire.status)
    await until(() => wire.items.length === 1 && direct.items.length === 2, '两边都拿到新的整本')
    rig.fake.updateBook('BTC-USDT', { bids: [['60000.0', '0']], asks: [['60000.2', '4']] })
    await until(() => direct.items.length === 3 && wire.items.length === 2, '两边都收到增量')
    expect(wire.items).toEqual(direct.items.slice(1))
    expect(wire.items[0].snapshot).toBe(true)
    expect(wire.items[1].snapshot).toBe(false)
    stopDirect()
    stopWire()
  })

  it('没有的能力：前端一侧的对象上没有对应方法', () => {
    expect(remote.feed!.getDepthHistory).toBeUndefined()
    expect(remote.feed!.getVolumeAtPrice).toBeUndefined()
    // 强平（#1778）已接：不在「没有的」之列。
    expect(remote.feed!.getLiquidations).toBeDefined()
    expect(remote.feed!.subscribeLiquidations).toBeDefined()
    expect(remote.feed!.getTrades).toBeDefined()
    expect(remote.feed!.subscribeDepth).toBeDefined()
    expect(remote.directory).toBeDefined()
  })

  it('数据源报错（不认识的品种）：消息原样到前端，错误代码是 source_error', async () => {
    const failure = await remote
      .feed!.getBars({ symbol: 'NOPE.OKX', interval: 'M1', limit: 10, signal: signal() })
      .catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(WireError)
    expect(failure).toMatchObject({ code: 'source_error' })
    expect((failure as Error).message).toMatch(/没有这个品种/)
  })

  it('sources.watch：断线时服务再推一次清单，trades 等能力变成 disconnected，重连后再推一次恢复', async () => {
    const lists: { sources: { capabilities: Record<string, { ok: boolean; reason?: { code: string } }> }[] }[] = []
    const channel = transport.link.open(
      'sources.watch',
      {},
      {
        data: (body) => lists.push(body as (typeof lists)[number]),
        status: () => {},
        done: () => {},
        error: () => {},
      },
    )
    await until(() => lists.length === 1, '第一份清单')
    expect(lists[0].sources[0].capabilities.trades?.ok).toBe(true)

    const got = collect<DepthUpdate>()
    const stop = rig.source.feed!.subscribeDepth!({ symbol: BTC }, got.push, got.status)
    await until(() => got.items.length === 1, '连上')
    rig.fake.dropSockets()
    await until(
      () => lists.some((list) => list.sources[0].capabilities.trades?.reason?.code === 'disconnected'),
      '清单里掉线',
    )
    await until(() => lists.at(-1)!.sources[0].capabilities.trades?.ok === true, '清单里恢复')
    stop()
    channel.close()
  })

  it('断线时服务把对应的请求回 unsupported，原因是 disconnected', async () => {
    const got = collect<DepthUpdate>()
    const stop = rig.source.feed!.subscribeDepth!({ symbol: BTC }, got.push, got.status)
    await until(() => got.items.length === 1, '连上')
    rig.fake.dropSockets()
    await until(() => !rig.adapter.info().capabilities.trades?.ok, '能力掉线')
    const error = await new Promise<WireError | null>((resolve) => {
      transport.link.open(
        'trades.get',
        { source: 'okx', symbol: BTC, limit: 5 },
        {
          data: () => {},
          status: () => {},
          done: () => resolve(null),
          error: resolve,
        },
      )
    })
    expect(error).toMatchObject({ code: 'unsupported', reason: { code: 'disconnected' } })
    stop()
  })
})
