// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, Datafeed, Trade } from '@katanaview/chart/datafeed'
import { createHistoryCache, TRADES_SPAN, type HistoryChunkId, type HistoryStore } from './history-cache'

// 块缓存包装（#394 PR 5）。拿一个「假交易所」当数据源：按 Datafeed 的语义（[start, end] 里最近的 limit 条）答，单次最多 CAP 条（照真实交易所的上限），
// 每次调用都记下来，所以「第二次不发请求」可以直接数。

const MIN = 60_000
const DAY = 86_400_000
const WALL = Date.UTC(2026, 9, 20, 12, 0, 0)
const D0 = Date.UTC(2026, 9, 10)
const signal = () => new AbortController().signal
const CAP = 5000

type Call = { kind: 'bars' | 'trades'; start?: number; end?: number; limit: number }

/** 每分钟一根 M1（close = 分钟序号）、每 100ms 一笔成交（id = 序号）。墙钟以后的不存在。 */
function exchange(options: { barsFrom?: number } = {}) {
  const calls: Call[] = []
  const barsFrom = options.barsFrom ?? 0
  const feed: Datafeed = {
    async getBars({ interval, start, end, limit }) {
      calls.push({ kind: 'bars', start, end, limit })
      if (interval !== 'M1') throw new Error(`假交易所只有 M1：${interval}`)
      const hi = Math.min(end ?? WALL, WALL)
      const lo = Math.max(start ?? 0, barsFrom)
      const first = Math.ceil(lo / MIN)
      const last = Math.floor(hi / MIN)
      const take = Math.min(limit, CAP, Math.max(0, last - first + 1))
      return Array.from({ length: take }, (_, index) => {
        const minute = last - take + 1 + index
        return { time: minute * MIN, open: minute, high: minute + 1, low: minute - 1, close: minute, volume: 1 }
      })
    },
    subscribeBars: () => () => {},
    async getTrades({ start, end, limit }) {
      calls.push({ kind: 'trades', start, end, limit })
      const hi = Math.min(end ?? WALL, WALL)
      const lo = Math.max(start ?? 0, 0)
      const first = Math.ceil(lo / 100)
      const last = Math.floor(hi / 100)
      const take = Math.min(limit, CAP, Math.max(0, last - first + 1))
      return Array.from({ length: take }, (_, index) => {
        const n = last - take + 1 + index
        return { id: String(n), time: n * 100, price: 100 + (n % 7), amount: 1, side: n % 2 ? 'buy' : 'sell' } as Trade
      })
    },
    subscribeTrades: () => () => {},
  }
  return { feed, calls }
}

/** 内存里的存储：记下每次读写。 */
function memoryStore() {
  const files = new Map<string, readonly (Bar | Trade)[]>()
  const writes: HistoryChunkId[] = []
  const key = (id: HistoryChunkId) => `${id.dataset}/${id.interval}/${id.start}`
  const store: HistoryStore = {
    async read(id) {
      return files.get(key(id)) ?? null
    },
    async write(id, rows) {
      writes.push(id)
      files.set(key(id), rows)
    },
  }
  return { store, files, writes }
}

const cacheOf = (store?: HistoryStore, extra: Parameters<typeof createHistoryCache>[0] = {}) =>
  createHistoryCache({ store, wall: () => WALL, ...extra })

describe('withHistoryCache：K 线', () => {
  it('读结果和直接问交易所一样（含 limit、边界、跨天），第二次同一段一个请求都不发', async () => {
    const raw = exchange()
    const { feed, calls } = raw
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const request = { symbol: 'X', interval: 'M1', start: D0 + 23 * 60 * MIN + 30 * MIN, end: D0 + DAY + 90 * MIN }
    const direct = await feed.getBars({ ...request, limit: 5000, signal: signal() })
    calls.length = 0
    const first = await cached.getBars({ ...request, limit: 5000, signal: signal() })
    expect(first).toEqual(direct)
    expect(first).toHaveLength(121)
    expect(calls.length).toBeGreaterThan(0)
    calls.length = 0
    expect(await cached.getBars({ ...request, limit: 5000, signal: signal() })).toEqual(direct)
    expect(calls).toHaveLength(0)
    // 同一块里的别的子区间、更小的 limit 也不发请求，答案仍是「区间里最近的 limit 根」。
    const sub = { ...request, start: D0 + DAY + 10 * MIN, end: D0 + DAY + 50 * MIN }
    const wantTail = await feed.getBars({ ...sub, limit: 7, signal: signal() })
    calls.length = 0
    expect(await cached.getBars({ ...sub, limit: 7, signal: signal() })).toEqual(wantTail)
    expect(calls).toHaveLength(0)
  })

  it('没给 start：从 end 往回按块找到够 limit；一整块都比 limit 多时只取一块', async () => {
    const { feed, calls } = exchange()
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const end = D0 + 3 * DAY + 600 * MIN
    const bars = await cached.getBars({ symbol: 'X', interval: 'M1', end, limit: 2000, signal: signal() })
    expect(bars).toEqual(await feed.getBars({ symbol: 'X', interval: 'M1', end, limit: 2000, signal: signal() }))
    expect(bars).toHaveLength(2000)
    calls.length = 0
    await cached.getBars({ symbol: 'X', interval: 'M1', end, limit: 2000, signal: signal() })
    expect(calls).toHaveLength(0)
  })

  it('没给 start 又凑不够 limit（历史比 limit 短）：整个请求透传，答案和交易所一样', async () => {
    const { feed } = exchange({ barsFrom: D0 + DAY - 10 * MIN })
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const end = D0 + DAY + 30 * MIN
    const want = await feed.getBars({ symbol: 'X', interval: 'M1', end, limit: 1000, signal: signal() })
    expect(want.length).toBeLessThan(1000)
    expect(await cached.getBars({ symbol: 'X', interval: 'M1', end, limit: 1000, signal: signal() })).toEqual(want)
  })

  it('取整块时交易所单次给不满一块（一天 8.64 万根秒线，单次最多 5000）：翻页取全，一根不缺不重', async () => {
    const calls: number[] = []
    const seconds: Datafeed = {
      subscribeBars: () => () => {},
      async getBars({ start, end, limit }) {
        calls.push(limit)
        const hi = Math.floor(Math.min(end ?? WALL, WALL) / 1000)
        const lo = Math.ceil(Math.max(start ?? 0, 0) / 1000)
        const take = Math.min(limit, CAP, Math.max(0, hi - lo + 1))
        return Array.from({ length: take }, (_, index) => {
          const n = hi - take + 1 + index
          return { time: n * 1000, open: n, high: n, low: n, close: n, volume: 1 }
        })
      },
    }
    const cached = cacheOf(memoryStore().store).wrap(seconds, 'fake')
    const request = {
      symbol: 'X',
      interval: 'S1',
      start: D0 + 1000,
      end: D0 + DAY - 1000,
      limit: 1_000_000,
      signal: signal(),
    }
    const bars = await cached.getBars(request)
    expect(bars).toHaveLength(86_400 - 1)
    expect(bars.every((bar, index) => bar.time === D0 + 1000 + index * 1000)).toBe(true)
    calls.length = 0
    await cached.getBars(request)
    expect(calls).toHaveLength(0)
  })

  it('周期不整除一天（周、7 分钟）或没给 end：不缓存，原样透传', async () => {
    const { feed, calls } = exchange()
    const { store, writes } = memoryStore()
    const cached = cacheOf(store).wrap(
      { ...feed, getBars: async (request) => (calls.push({ kind: 'bars', limit: request.limit }), []) },
      'fake',
    )
    await cached.getBars({ symbol: 'X', interval: 'W', end: D0, limit: 5, signal: signal() })
    await cached.getBars({ symbol: 'X', interval: 'M7', end: D0, limit: 5, signal: signal() })
    await cached.getBars({ symbol: 'X', interval: 'M1', limit: 5, signal: signal() })
    expect(calls).toHaveLength(3)
    expect(writes).toHaveLength(0)
  })

  it('没过完的块（当前这一天）一条都不写进存储，也不留在内存：每次都问交易所，以后补上的新一根读得到', async () => {
    let now = WALL
    const { feed, calls } = exchange()
    const { store, writes } = memoryStore()
    const cache = createHistoryCache({ store, wall: () => now })
    const cached = cache.wrap(feed, 'fake')
    const today = Math.floor(WALL / DAY) * DAY
    const request = { symbol: 'X', interval: 'M1', start: today, end: WALL, limit: 5000 }
    const first = await cached.getBars({ ...request, signal: signal() })
    expect(first.at(-1)!.time).toBe(Math.floor(WALL / MIN) * MIN)
    expect(writes).toHaveLength(0)
    calls.length = 0
    await cached.getBars({ ...request, signal: signal() })
    expect(calls.length).toBeGreaterThan(0)
    // 一天过完又过了 settle，同一块才落盘。
    now = today + DAY + 3 * MIN + 1
    await cached.getBars({ ...request, end: today + DAY - 1, signal: signal() })
    expect(writes.map((id) => id.start)).toEqual([today])
  })
})

describe('withHistoryCache：没过完的最新一块交给存储的 refresh', () => {
  const today = Math.floor(WALL / DAY) * DAY
  const request = { symbol: 'X', interval: 'M1', start: today, end: WALL, limit: 5000 }

  it('存储实现了 refresh：最新一块走它（拿到的是翻页取全的 fetch），答案是 refresh 回的整块里落在请求范围的', async () => {
    const { feed, calls } = exchange()
    const seen: { id: HistoryChunkId; fetched: number }[] = []
    const store: HistoryStore = {
      ...memoryStore().store,
      async refresh(id, fetch) {
        const bars = await fetch(id.start, id.end)
        seen.push({ id, fetched: bars.length })
        return bars
      },
    }
    const cached = cacheOf(store).wrap(feed, 'fake')
    const bars = await cached.getBars({ ...request, signal: signal() })
    expect(bars).toEqual(await feed.getBars({ ...request, signal: signal() }))
    expect(seen).toHaveLength(1)
    expect(seen[0].id).toMatchObject({ dataset: 'bars', interval: 'M1', start: today, end: today + DAY })
    expect(seen[0].fetched).toBeGreaterThan(0)
    expect(calls.length).toBeGreaterThan(0)
  })

  it('refresh 回 null 或抛错：直接问数据源，答案不变；数据源本身的错照常抛出', async () => {
    const { feed } = exchange()
    const logs: string[] = []
    for (const refresh of [async () => null, async () => Promise.reject(new Error('仓库坏了'))] as const) {
      const cached = createHistoryCache({
        store: { ...memoryStore().store, refresh },
        wall: () => WALL,
        log: (message) => logs.push(message),
      }).wrap(feed, 'fake')
      expect(await cached.getBars({ ...request, signal: signal() })).toEqual(
        await feed.getBars({ ...request, signal: signal() }),
      )
    }
    expect(logs.filter((m) => m.includes('接不上'))).toHaveLength(1)
  })

  it('已经过完的块不走 refresh', async () => {
    const { feed } = exchange()
    let refreshed = 0
    const store: HistoryStore = {
      ...memoryStore().store,
      async refresh() {
        refreshed++
        return null
      },
    }
    const cached = cacheOf(store).wrap(feed, 'fake')
    await cached.getBars({ symbol: 'X', interval: 'M1', start: D0, end: D0 + DAY - 1, limit: 5000, signal: signal() })
    expect(refreshed).toBe(0)
  })
})

describe('withHistoryCache：整块收不收（accept，#3031）', () => {
  const request = { symbol: 'X', interval: 'M1', start: D0, end: D0 + DAY - 1, limit: 5000 }

  it('accept 回原因：这一块照样交给请求方，但不写存储、不留内存，记日志；下次再问数据源', async () => {
    const { feed, calls } = exchange()
    const { store, writes } = memoryStore()
    const logs: string[] = []
    const seen: HistoryChunkId[] = []
    const cached = createHistoryCache({ store, wall: () => WALL, log: (message) => logs.push(message) }).wrap(
      feed,
      'fake',
      {
        accept: (id, rows) => {
          seen.push(id)
          return rows.length > 0 ? '少 3 根' : null
        },
      },
    )
    const direct = await feed.getBars({ ...request, signal: signal() })
    calls.length = 0
    expect(await cached.getBars({ ...request, signal: signal() })).toEqual(direct)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ source: 'fake', symbol: 'X', interval: 'M1', start: D0, end: D0 + DAY })
    expect(writes).toHaveLength(0)
    expect(logs.some((message) => message.includes('不收') && message.includes('少 3 根'))).toBe(true)
    const asked = calls.length
    expect(asked).toBeGreaterThan(0)
    await cached.getBars({ ...request, signal: signal() })
    expect(calls.length).toBe(2 * asked)
  })

  it('accept 回 null：照常写存储，第二次不问数据源', async () => {
    const { feed, calls } = exchange()
    const { store, writes } = memoryStore()
    const cached = cacheOf(store).wrap(feed, 'fake', { accept: () => null })
    await cached.getBars({ ...request, signal: signal() })
    expect(writes).toHaveLength(1)
    calls.length = 0
    await cached.getBars({ ...request, signal: signal() })
    expect(calls).toHaveLength(0)
  })

  it('给了 accept 的包装不走存储的 refresh：最新一块直接问数据源（refresh 会把半块存成暂定的）', async () => {
    const { feed } = exchange()
    let refreshed = 0
    const store: HistoryStore = {
      ...memoryStore().store,
      async refresh() {
        refreshed++
        return null
      },
    }
    const today = Math.floor(WALL / DAY) * DAY
    const cached = cacheOf(store).wrap(feed, 'fake', { accept: () => null })
    const bars = await cached.getBars({ ...request, start: today, end: WALL, signal: signal() })
    expect(bars.length).toBeGreaterThan(0)
    expect(refreshed).toBe(0)
  })
})

describe('withHistoryCache：逐笔', () => {
  it('同一段读两次，第二次不发请求；结果和交易所一样（含 limit 取最近的）', async () => {
    const { feed, calls } = exchange()
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const start = D0 + 2 * TRADES_SPAN + 1234
    const end = D0 + 4 * TRADES_SPAN + 777
    const want = await feed.getTrades!({ symbol: 'X', start, end, limit: CAP, signal: signal() })
    calls.length = 0
    const first = await cached.getTrades!({ symbol: 'X', start, end, limit: CAP, signal: signal() })
    expect(first).toEqual(want)
    expect(calls.length).toBeGreaterThan(0)
    calls.length = 0
    expect(await cached.getTrades!({ symbol: 'X', start, end, limit: CAP, signal: signal() })).toEqual(want)
    expect(calls).toHaveLength(0)
    const few = await cached.getTrades!({ symbol: 'X', start, end, limit: 10, signal: signal() })
    expect(few).toEqual(want.slice(-10))
    expect(calls).toHaveLength(0)
  })

  it('一块的笔数多过一页（5 分钟 3000 笔，页 4000 不满；这里 5 分钟 = 3000 笔，造一个每毫秒一笔的交易所撑到多页）', async () => {
    // 每毫秒一笔：5 分钟 30 万笔，单次最多 5000，一页 4000，要翻 75 页；同一毫秒不重不漏。
    const calls: number[] = []
    const dense: Datafeed = {
      getBars: async () => [],
      subscribeBars: () => () => {},
      async getTrades({ start, end, limit }) {
        calls.push(limit)
        const hi = Math.min(end ?? WALL, WALL)
        const lo = Math.max(start ?? 0, 0)
        const take = Math.min(limit, CAP, Math.max(0, hi - lo + 1))
        return Array.from({ length: take }, (_, index) => {
          const n = hi - take + 1 + index
          return { id: String(n), time: n, price: 1, amount: 1, side: 'buy' as const }
        })
      },
    }
    const cached = cacheOf(memoryStore().store).wrap(dense, 'fake')
    const from = D0 + TRADES_SPAN
    const trades = await cached.getTrades!({
      symbol: 'X',
      start: from,
      end: from + TRADES_SPAN - 1,
      limit: 10_000_000,
      signal: signal(),
    })
    expect(trades).toHaveLength(TRADES_SPAN)
    expect(trades[0].time).toBe(from)
    expect(new Set(trades.map((trade) => trade.id)).size).toBe(TRADES_SPAN)
    expect(trades.every((trade, index) => index === 0 || trades[index - 1].time < trade.time)).toBe(true)
  })

  it('同一毫秒的笔多过一页：取不全就报错，不存半块', async () => {
    const { store, writes } = memoryStore()
    const flood: Datafeed = {
      getBars: async () => [],
      subscribeBars: () => () => {},
      getTrades: async ({ end, limit }) =>
        Array.from({ length: Math.min(limit, 4000) }, (_, index) => ({
          id: String(index),
          time: Math.min(end ?? 0, D0 + TRADES_SPAN + 5),
          price: 1,
          amount: 1,
          side: 'buy' as const,
        })),
    }
    const cached = cacheOf(store).wrap(flood, 'fake')
    await expect(
      cached.getTrades!({
        symbol: 'X',
        start: D0 + TRADES_SPAN,
        end: D0 + 2 * TRADES_SPAN - 1,
        limit: 10,
        signal: signal(),
      }),
    ).rejects.toThrow('多过一页')
    expect(writes).toHaveLength(0)
  })

  it('没给 start：往回找够 limit 就停；稀得找不够就整个透传', async () => {
    const { feed, calls } = exchange()
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const end = D0 + 10 * TRADES_SPAN
    const want = await feed.getTrades!({ symbol: 'X', end, limit: 100, signal: signal() })
    calls.length = 0
    expect(await cached.getTrades!({ symbol: 'X', end, limit: 100, signal: signal() })).toEqual(want)
    const afterFirst = calls.length
    expect(await cached.getTrades!({ symbol: 'X', end, limit: 100, signal: signal() })).toEqual(want)
    expect(calls).toHaveLength(afterFirst)
  })
})

describe('withHistoryCache：并发与放弃', () => {
  it('同一块同时被两个请求要，只发一份请求', async () => {
    const { feed, calls } = exchange()
    const cached = cacheOf(memoryStore().store).wrap(feed, 'fake')
    const request = { symbol: 'X', start: D0, end: D0 + TRADES_SPAN - 1, limit: 100 }
    const [a, b] = await Promise.all([
      cached.getTrades!({ ...request, signal: signal() }),
      cached.getTrades!({ ...request, signal: signal() }),
    ])
    expect(a).toEqual(b)
    // 一块 5 分钟 3000 笔，一页 4000 不满：整块一个请求。
    expect(calls).toHaveLength(1)
  })

  it('一个请求放弃了，另一个照样拿到；全放弃了才中止在途请求', async () => {
    let aborted = 0
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => (release = resolve))
    const slow: Datafeed = {
      getBars: async ({ signal: inner }) => {
        inner.addEventListener('abort', () => (aborted += 1))
        await gate
        return []
      },
      subscribeBars: () => () => {},
    }
    const cached = cacheOf().wrap(slow, 'fake')
    const one = new AbortController()
    const two = new AbortController()
    const request = { symbol: 'X', interval: 'M1', start: D0, end: D0 + DAY - 1, limit: 10 }
    const first = cached.getBars({ ...request, signal: one.signal })
    const second = cached.getBars({ ...request, signal: two.signal })
    one.abort()
    await expect(first).rejects.toBeDefined()
    expect(aborted).toBe(0)
    release()
    await expect(second).resolves.toEqual([])

    const three = new AbortController()
    const third = cached.getBars({ ...request, symbol: 'Y', signal: three.signal })
    three.abort()
    await expect(third).rejects.toBeDefined()
    expect(aborted).toBe(1)
  })
})

describe('withHistoryCache：存储', () => {
  it('不给存储就只用内存：第二次不发请求；内存放不下的块被淘汰后再取', async () => {
    const { feed, calls } = exchange()
    const cached = createHistoryCache({ wall: () => WALL, memoryRows: 1500 }).wrap(feed, 'fake')
    const day = (index: number) => ({
      symbol: 'X',
      interval: 'M1',
      start: D0 + index * DAY,
      end: D0 + index * DAY + DAY - 1,
      limit: 5000,
      signal: signal(),
    })
    await cached.getBars(day(0))
    calls.length = 0
    await cached.getBars(day(0))
    expect(calls).toHaveLength(0)
    await cached.getBars(day(1))
    calls.length = 0
    await cached.getBars(day(0))
    expect(calls.length).toBeGreaterThan(0)
  })

  it('存储读出错：记日志，改从交易所取；写出错：照常返回数据', async () => {
    const { feed } = exchange()
    const logs: string[] = []
    const broken: HistoryStore = {
      read: async () => {
        throw new Error('读坏了')
      },
      write: async () => {
        throw new Error('写坏了')
      },
    }
    const cached = cacheOf(broken, { log: (message) => logs.push(message) }).wrap(feed, 'fake')
    const bars = await cached.getBars({
      symbol: 'X',
      interval: 'M1',
      start: D0,
      end: D0 + 10 * MIN,
      limit: 100,
      signal: signal(),
    })
    expect(bars).toHaveLength(11)
    expect(logs).toHaveLength(2)
  })

  it('没有逐笔的数据源，包出来的也没有逐笔；实时订阅原样透传', () => {
    const { feed } = exchange()
    const { getTrades: _drop, subscribeTrades: _keep, ...barsOnly } = feed
    const wrapped = cacheOf().wrap(barsOnly, 'fake')
    expect(wrapped.getTrades).toBeUndefined()
    expect(cacheOf().wrap(feed, 'fake').subscribeBars).toBe(feed.subscribeBars)
  })
})
