// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import { createHistoryCache, type HistoryCache } from '@katanaview/market'
import type { ServiceClock } from '@katanaview/market/wire'
import { T0, sampleExchange, serveAggTrades, serveKlines, FAST } from '../dev/binance-test-support.ts'
import type { FakeBinance } from '../dev/fake-binance.ts'
import { startFakeOkx, type FakeOkx } from '../dev/fake-okx.ts'
import { FAKE_NOW, fakeBarTime } from '../dev/fake-okx-data.ts'
import { createDiskHistoryStore } from '../history-store.ts'
import { binanceAdapter } from './binance/index.ts'
import { createOkxAdapter } from './okx/adapter.ts'
import { createOkxRest } from './okx/rest.ts'
import { createOkxStream } from './okx/stream.ts'

// 两个交易所的回放接上块缓存（#394 PR 5）：同一段回放读两遍，第二遍（新的缓存对象、同一个磁盘目录，等于重启过）一个 REST 请求都不发，结果一样。
// 缓存是通用包装，这里证明两个适配器的 replay 路径都接上了它，而不是证明缓存本身（那在 market 与 history-store 的测试里）。

const MINUTE = 60_000
const WALL = Date.UTC(2026, 9, 25)
const signal = () => new AbortController().signal
const pausedAt = (time: number): ServiceClock => ({ now: () => time, every: () => () => {} })

let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'katana-history-'))
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

/** 每次调用造一份新缓存：内存是空的，只有磁盘上的块在，等于服务重启过。 */
const reopen = (): HistoryCache =>
  createHistoryCache({ store: createDiskHistoryStore({ dir: directory }), wall: () => WALL })

describe('币安的回放', () => {
  let fake: FakeBinance
  afterEach(async () => {
    await fake.close()
  })

  it('K 线与逐笔：第二遍从磁盘来，不发 REST 请求', async () => {
    fake = await sampleExchange()
    serveKlines(fake, 'perp', () => 120)
    serveAggTrades(fake, 'spot', () => 500)
    const play = async () => {
      const adapter = binanceAdapter({ endpoints: fake.endpoints, tuning: FAST, historyCache: reopen() })
      const replay = adapter.replay!(pausedAt(T0 + 30 * MINUTE + 15_000))
      const bars = await replay.feed!.getBars({
        symbol: 'BTCUSDT.P@binance',
        interval: 'M1',
        limit: 5,
        signal: signal(),
      })
      const trades = await adapter.replay!(pausedAt(T0 + 1000)).feed!.getTrades!({
        symbol: 'BTCUSDT@binance',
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
    const request = { symbol: 'BTCUSDT.P@binance', interval: 'M1', limit: 5, signal: signal() }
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

  it('K 线与逐笔：第二遍从磁盘来，不发 REST 请求', async () => {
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
        symbol: 'BTCUSDT@okx',
        interval: 'M1',
        limit: 3,
        signal: signal(),
      })
      const trades = await adapter.replay!(pausedAt(FAKE_NOW + 1000)).feed!.getTrades!({
        symbol: 'BTCUSDT@okx',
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
