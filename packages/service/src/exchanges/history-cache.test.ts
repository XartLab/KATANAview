// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createHistoryCache, type HistoryCache, type HistoryChunkId } from '@katanaview/market/history-cache'
import { type Bar, type Trade } from '@katanaview/market/datafeed'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { T0, sampleExchange, serveAggTrades, serveKlines, FAST } from '../dev/binance-test-support.ts'
import type { FakeBinance } from '../dev/fake-binance.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { FAKE_NOW, fakeBarTime } from '../dev/fake-okx-data.ts'
import { binanceAdapter } from './binance/index.ts'
import { createOkxAdapter } from './okx/adapter.ts'
import { createOkxRest } from './okx/rest.ts'
import { createOkxStream } from './okx/stream.ts'

// 两个交易所的回放接上块缓存（#394 PR 5）：同一段回放读两遍，第二遍（新的缓存对象、同一份存储，等于重启过）一个 REST 请求都不发，结果一样。
// 缓存是通用包装，这里证明两个适配器的 replay 路径都接上了它，而不是证明缓存本身（那在 market 的测试里）。

const MINUTE = 60_000
const WALL = Date.UTC(2026, 9, 25)
const signal = () => new AbortController().signal
const pausedAt = (time: number): ServiceClock => ({ now: () => time, every: () => () => {} })

// 存储用内存里的一张表代替磁盘（磁盘那一层是本地仓库，它的读写在 warehouse/ 的测试里）：几份缓存共用它，等于服务重启过。
let stored: Map<string, readonly (Bar | Trade)[]>
beforeEach(() => {
  stored = new Map()
})

const chunkKey = (id: HistoryChunkId) => `${id.source}/${id.symbol}/${id.dataset}/${id.interval}/${id.start}`
/** 每次调用造一份新缓存：内存里的热缓存是空的，只有存储里的块在，等于服务重启过。 */
const reopen = (): HistoryCache =>
  createHistoryCache({
    store: {
      read: async (id) => stored.get(chunkKey(id)) ?? null,
      write: async (id, rows) => void stored.set(chunkKey(id), rows),
    },
    wall: () => WALL,
  })

describe('币安的回放', () => {
  let fake: FakeBinance
  afterEach(async () => {
    await fake.close()
  })

  it('K 线与逐笔：第二遍从存储来，不发 REST 请求', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'perp', () => 120)
    serveAggTrades(fake, 'spot', () => 500)
    const play = async () => {
      const adapter = binanceAdapter({ endpoints: fake.endpoints, tuning: FAST, historyCache: reopen() })
      const replay = adapter.replay!(pausedAt(T0 + 30 * MINUTE + 15_000))
      const bars = await replay.feed!.getBars({
        symbol: 'BTCUSDT-PERP.BINANCE',
        interval: 'M1',
        limit: 5,
        signal: signal(),
      })
      const trades = await adapter.replay!(pausedAt(T0 + 1000)).feed!.getTrades!({
        symbol: 'BTCUSDT.BINANCE',
        start: T0,
        limit: 1000,
        signal: signal(),
      })
      return { bars, trades }
    }
    const first = await play()
    expect(first.bars.map((bar) => (bar.time - T0) / MINUTE)).toEqual([26, 27, 28, 29, 30])
    expect(first.trades.at(-1)!.id).toBe('100')
    const sent = fake.requests.length
    expect(sent).toBeGreaterThan(0)

    const second = await play()
    expect(second).toEqual(first)
    expect(fake.requests.length).toBe(sent)
  })

  it('不给缓存就和以前一样：每次都发请求', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'perp', () => 120)
    const adapter = binanceAdapter({ endpoints: fake.endpoints, tuning: FAST })
    const replay = adapter.replay!(pausedAt(T0 + 30 * MINUTE + 15_000))
    const request = { symbol: 'BTCUSDT-PERP.BINANCE', interval: 'M1', limit: 5, signal: signal() }
    await replay.feed!.getBars(request)
    const sent = fake.requests.length
    await replay.feed!.getBars(request)
    expect(fake.requests.length).toBeGreaterThan(sent)
  })
})

describe('OKX 的回放', () => {
  let fake: FakeOkx
  afterEach(async () => {
    await fake.close()
  })

  it('K 线与逐笔：第二遍从存储来，不发 REST 请求', async () => {
    fake = await startFakeOkx()
    const adapters: { close(): void }[] = []
    const play = async () => {
      const adapter = createOkxAdapter({
        rest: createOkxRest({ baseUrl: fake.url, rateLimit: false }),
        stream: createOkxStream({ wsUrl: fake.wsUrl, reconnectMs: 20, log: () => {} }),
        depthBackoff: () => 0,
        log: () => {},
        historyCache: reopen(),
      })
      adapters.push(adapter)
      const bars = await adapter.replay!(pausedAt(fakeBarTime(10, MINUTE) + 30_000)).feed!.getBars({
        symbol: 'BTCUSDT.OKX',
        interval: 'M1',
        limit: 3,
        signal: signal(),
      })
      const trades = await adapter.replay!(pausedAt(FAKE_NOW + 1000)).feed!.getTrades!({
        symbol: 'BTCUSDT.OKX',
        start: FAKE_NOW - 120_000,
        limit: 2000,
        signal: signal(),
      })
      return { bars, trades }
    }
    const first = await play()
    expect(first.bars).toHaveLength(3)
    expect(first.trades.length).toBeGreaterThan(100)
    const sent = fake.requests.filter((item) => item.path.includes('/market/')).length

    const second = await play()
    expect(second).toEqual(first)
    expect(fake.requests.filter((item) => item.path.includes('/market/')).length).toBe(sent)
    for (const adapter of adapters) adapter.close()
  })
})
