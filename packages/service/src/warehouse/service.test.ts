// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vite-plus/test'
import type { BarsRequest } from '@katanaview/chart/datafeed'
import { createSimFeed, loadSimDirectory } from '@katanaview/market/sim'
import type { ServedFeed } from '@katanaview/market/wire'
import { createServiceHistoryCache, type ServiceHistoryCache } from './service-cache.ts'

// 服务级（#1623 验收，写法照 OKX 的一致性测试 packages/service/src/exchanges/okx/conformance.test.ts）：
// 模拟行情的 K 线经历史块缓存、落进本地仓库、再读出来，要与直接从源取的逐项相等；第二次读（新的进程：新的缓存对象，内存是空的）不再问源，断网也读得出已存的。

const NOW = Date.UTC(2026, 9, 25, 12, 0, 0)
const clock = { now: () => NOW, every: () => () => {} }
const feed = createSimFeed(clock)
const { instruments } = loadSimDirectory(clock)
const ASHARE = instruments.find((i) => i.venue === 'sse')!
const signal = () => new AbortController().signal

let root: string
let live: ServiceHistoryCache[]
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'katana-service-warehouse-'))
  live = []
})
afterEach(async () => {
  await Promise.all(live.map((c) => c.close()))
  await rm(root, { recursive: true, force: true })
})

/**
 * 一个会数请求的、可以「断网」的源：包着模拟行情。plain 为真时把 K 线整理成真实 A 股连接器给的样子（没有主动买入量、成交量是整股），
 * 这样的 K 线标准装得下，会进仓库；模拟行情本身的 K 线带主动买入量与小数成交量，标准装不下，走旧缓存（见最后一条）。
 */
function sourceOf(plain = true) {
  const state = { calls: 0, offline: false }
  const served: ServedFeed = {
    ...feed,
    async getBars(request: BarsRequest) {
      state.calls++
      if (state.offline) throw new Error('断网了')
      return direct(request, plain)
    },
    subscribeBars: feed.subscribeBars as ServedFeed['subscribeBars'],
  }
  return { state, served }
}

const direct = async (request: BarsRequest, plain: boolean) =>
  (await feed.getBars(request)).map((bar) => {
    if (!plain) return bar
    const { buyVolume: _omit, ...rest } = bar
    return { ...rest, volume: Math.round(bar.volume) }
  })

function open() {
  const service = createServiceHistoryCache(root, undefined, { now: () => NOW, backfill: false })
  live.push(service)
  return service
}

const DAY = 86_400_000
const requests = (symbol: string, interval: string, from: number, to: number, limit: number): BarsRequest => ({
  symbol,
  interval,
  start: from,
  end: to,
  limit,
  signal: signal(),
})

describe('模拟行情的 K 线经仓库读出', () => {
  it('A 股日线：第一次从源取并存进仓库，第二次（新缓存对象）从仓库读，逐项相等、不问源；断网也读得出', async () => {
    const { state, served } = sourceOf()
    // 请求的终点离现在远一点：终点所在的那个 28 天的块要整块过完才进缓存，没过完的块每次都直接问源（历史块缓存的设计）
    const request = requests(ASHARE.ref, 'D', NOW - 130 * DAY, NOW - 40 * DAY, 200)
    const want = await direct(request, true)
    expect(want.length).toBeGreaterThan(30)

    const first = open()
    const viaFirst = await first.cache.wrap(served, 'sim').getBars(request)
    expect(viaFirst).toEqual(want)
    await first.close()
    const series = await (await first.warehouse)!.list()
    expect(series.map((s) => s.instrument)).toContain(`${ASHARE.symbol}.SIM`) // 真的进了仓库，不是旧缓存

    const calls = state.calls
    state.offline = true // 断网
    const second = open()
    const viaSecond = await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })
    expect(viaSecond).toEqual(want)
    expect(state.calls).toBe(calls) // 一次都没问源
  })

  it('A 股 1 分钟线：同样逐项相等', async () => {
    const { served } = sourceOf()
    const day = Date.UTC(2026, 8, 14) // 2026-09-14 周一，早于现在一个多月，所在的块都过完了
    const request = requests(ASHARE.ref, 'M1', day, day + 2 * DAY, 2000)
    const want = await direct(request, true)
    expect(want.length).toBeGreaterThan(200)
    const first = open()
    expect(await first.cache.wrap(served, 'sim').getBars(request)).toEqual(want)
    await first.close()
    expect((await (await first.warehouse)!.list()).map((s) => s.schema)).toEqual(['ohlcv-1m'])
    const second = open()
    expect(await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })).toEqual(want)
  })
})

describe('仓库装不下的 K 线走旧缓存，结果照样一致', () => {
  it('带主动买入量的 K 线（币安的样子）：不进仓库，第二次仍从旧缓存读、不问源', async () => {
    const { state, served } = sourceOf(false)
    const request = requests(ASHARE.ref, 'D', NOW - 130 * DAY, NOW - 40 * DAY, 200)
    const want = await direct(request, false)
    const first = open()
    expect(await first.cache.wrap(served, 'sim').getBars(request)).toEqual(want)
    await first.close()
    expect(await (await first.warehouse)!.list()).toEqual([])
    const calls = state.calls
    const second = open()
    expect(await second.cache.wrap(served, 'sim').getBars({ ...request, signal: signal() })).toEqual(want)
    expect(state.calls).toBe(calls)
  })
})
