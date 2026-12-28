// SPDX-License-Identifier: AGPL-3.0-only
// 自选小图的取数（#2978）：限并发、后进先出、划过去的不取、过了 TTL 只取增量、全放手后清空。
// 数据经内存里的本机服务链路（test-service.ts 的 simWire，模拟市场的纯函数，时钟固定在一个交易日的 10:30），
// 只在数据源外面包一层记下每次 getBars 的参数、由用例决定什么时候放行，好数「同时有几个在路上」。
import type { Bar, BarsRequest } from '@katanaview/market/datafeed'
import { cnDay } from '@katanaview/market/cn-minichart'
import { afterEach, beforeAll, describe, expect, it, vi } from 'vite-plus/test'
import { simWire } from '../../connections/service/test-service'
import { createServiceSources } from '../../connections/sources/service-sources'
import type { DataSource } from '../../connections/sources/source-types'
import { acquireMini, miniStats, readMini, resetMini } from './minichart-store'

const NOW = Date.parse('2026-10-27T10:30:00+08:00')
const clock = { now: () => NOW, every: () => () => {} }
const wire = simWire(clock)
const sources = createServiceSources({ link: wire.link })
sources.set([wire.info])
const sim = sources.get('service:sim')!

const STOCKS = ['605990.XSHG', '004998.XSHE', '309790.XSHE', '689990.XSHG', '920999.BJSE', '004997.XSHE']

/** 每次 getBars 记下请求，等用例 release 才用真的模拟数据回答。 */
function gated() {
  const calls: { request: BarsRequest; release: () => Promise<void>; answer: (bars: Bar[]) => void }[] = []
  const real = sim.feed()
  const source: DataSource = {
    ...sim,
    feed: () => ({
      ...real,
      getBars: (request) =>
        new Promise<Bar[]>((resolve, reject) => {
          calls.push({
            request,
            release: () => real.getBars({ ...request, signal: new AbortController().signal }).then(resolve, reject),
            answer: resolve,
          })
        }),
    }),
  }
  return { source, calls }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeAll(async () => {
  // 链路连上、数据源清单到了再开始。
  await sim.feed().getBars({ symbol: STOCKS[0], interval: 'M1', limit: 1, signal: new AbortController().signal })
})

afterEach(() => {
  vi.useRealTimers()
  resetMini()
})

describe('自选小图的取数', () => {
  it('同时最多 4 个在路上；排着的后要的先取；轮到之前放手的不取', async () => {
    const { source, calls } = gated()
    const releases = STOCKS.map((symbol) => acquireMini('minute', source, symbol))
    // 一屏的格子同一拍里要：空着的 4 个位置按要的次序先发（最上面几行），其余排队。
    expect(calls.map((call) => call.request.symbol)).toEqual(STOCKS.slice(0, 4))
    expect(miniStats()).toMatchObject({ inFlight: 4, queued: 2 })
    // 排着的 920999 划出视口了；空出一个位置时先取最后要的 004997，920999 不发请求。
    releases[4]()
    await calls[0].release()
    await settle()
    expect(calls.map((call) => call.request.symbol)).toEqual([...STOCKS.slice(0, 4), STOCKS[5]])
    for (const call of calls.slice(1)) await call.release()
    await settle()
    expect(calls).toHaveLength(5)
    expect(miniStats()).toMatchObject({ inFlight: 0, queued: 0 })
  })

  it('取到的是当天到现在的分钟柱；过了 60 秒只从最后一根起取（增量），按时间合并', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW })
    const { source, calls } = gated()
    const release = acquireMini('minute', source, STOCKS[0])
    expect(calls[0].request).toMatchObject({ interval: 'M1', limit: 320 })
    expect(calls[0].request.start).toBeUndefined()
    await calls[0].release()
    await vi.advanceTimersByTimeAsync(0)
    const first = readMini('minute', source, STOCKS[0]).bars!
    const today = first.filter((bar) => cnDay(bar.time) === cnDay(NOW))
    // 09:30 到 10:30 开盘的 61 根（10:30 那根是走着的）。
    expect(today).toHaveLength(61)
    expect(first.length).toBeLessThanOrEqual(320)
    await vi.advanceTimersByTimeAsync(59_000)
    expect(calls).toHaveLength(1)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(calls).toHaveLength(2)
    expect(calls[1].request.start).toBe(first[first.length - 1].time)
    await calls[1].release()
    await vi.advanceTimersByTimeAsync(0)
    const second = readMini('minute', source, STOCKS[0]).bars!
    expect(second.map((bar) => bar.time)).toEqual(first.map((bar) => bar.time))
    release()
  })

  it('全部放手 60 秒后清空缓存、不再定时取；没放手前缓存里的不重取', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW })
    const { source, calls } = gated()
    const release = acquireMini('day', source, STOCKS[1])
    expect(calls[0].request).toMatchObject({ interval: 'D', limit: 61 })
    await calls[0].release()
    await vi.advanceTimersByTimeAsync(0)
    expect(readMini('day', source, STOCKS[1]).bars?.length).toBeGreaterThan(20)
    release()
    // 滚回来：还在缓存里、没过 TTL，不重取。
    const again = acquireMini('day', source, STOCKS[1])
    expect(calls).toHaveLength(1)
    again()
    expect(miniStats().entries).toBe(1)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(miniStats()).toMatchObject({ entries: 0, holders: 0 })
    expect(readMini('day', source, STOCKS[1]).bars).toBeNull()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(calls).toHaveLength(1)
  })

  it('取不到写原因，留着上一次的柱', async () => {
    const real = sim.feed()
    let fail = false
    const source: DataSource = {
      ...sim,
      feed: () => ({
        ...real,
        getBars: (request) => (fail ? Promise.reject(new Error('上游超时')) : real.getBars(request)),
      }),
    }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: NOW })
    const release = acquireMini('minute', source, STOCKS[2])
    await vi.waitFor(() => expect(readMini('minute', source, STOCKS[2]).bars).not.toBeNull())
    const bars = readMini('minute', source, STOCKS[2]).bars
    fail = true
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(readMini('minute', source, STOCKS[2]).error).toBe('上游超时'))
    expect(readMini('minute', source, STOCKS[2]).bars).toBe(bars)
    release()
  })

  it('缓存满 500 只以后，新滚进视口的第 501 只照样发请求、取到数（不被淘汰掉）', async () => {
    const { source, calls } = gated()
    // 先让 500 只取完并放手（都进缓存、都没人看）；这 500 只直接答空表，不经链路（链路对一下子开 500 个通道限流）。
    for (let i = 0; i < 500; i += 1) {
      const release = acquireMini('day', source, `F${i}USDT.SIM`)
      calls[i].answer([])
      await settle()
      release()
    }
    await settle()
    expect(miniStats().entries).toBe(500)
    const release = acquireMini('day', source, STOCKS[0])
    expect(calls).toHaveLength(501)
    expect(calls[500].request.symbol).toBe(STOCKS[0])
    await calls[500].release()
    await settle()
    await vi.waitFor(() => expect(readMini('day', source, STOCKS[0]).bars?.length).toBeGreaterThan(20))
    expect(miniStats().entries).toBe(500)
    release()
  })
})
