// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Trade } from '@katanaview/market/wire/datafeed'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { createServiceHistoryCache } from '../../warehouse/service-cache.ts'
import { createOkxAdapter } from './adapter.ts'
import type { OkxRest } from './rest.ts'
import type { OkxStream } from './stream.ts'
import type { OkxLinkState, OkxPush, OkxTrade } from './types.ts'

// 存着逐笔的 OKX 适配器（#1786），与逐笔历史、断线补齐里两处会悄悄少成交的地方。交易所是内存里的假实现，成交号从 1 起连着。

const BTC = 'BTCUSDT-PERP.OKX'
const NOW = Date.UTC(2026, 11, 20, 12)
const STEP = 1000

const cleanups: (() => unknown)[] = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function setup(count: number, options: { archive?: boolean } = {}) {
  /** 第 id 笔在 NOW 之前 (count − id) 秒；count 之后的是后来的。 */
  const raw = (id: number): OkxTrade => ({
    instId: 'BTC-USDT-SWAP',
    tradeId: String(id),
    px: String(60000 + (id % 7)),
    sz: '100',
    side: id % 2 ? 'buy' : 'sell',
    ts: String(NOW - (count - id) * STEP),
  })
  const state = {
    last: count,
    pages: 0,
    gate: Promise.resolve(),
    now: NOW,
    /** 给了就当最近一页（最新的在前）。 */
    recent: null as OkxTrade[] | null,
    /** 最近一页什么时候答、问过几次；答的是问的那一刻的。 */
    latest: Promise.resolve(),
    asked: 0,
  }
  const newest = (before: number, limit: number) => {
    const out: OkxTrade[] = []
    for (let id = Math.min(before - 1, state.last); id >= 1 && out.length < limit; id--) out.push(raw(id))
    return out
  }
  const swap = {
    instType: 'SWAP',
    instId: 'BTC-USDT-SWAP',
    baseCcy: '',
    quoteCcy: '',
    uly: 'BTC-USDT',
    settleCcy: 'USDT',
    ctVal: '0.01',
    ctValCcy: 'BTC',
    ctMult: '1',
    tickSz: '0.1',
    lotSz: '0.01',
    minSz: '0.01',
    state: 'live',
    listTime: '0',
  }
  const rest = {
    instruments: async (type: string) => (type === 'SWAP' ? [swap] : []),
    trades: async ({ limit }: { limit: number }) => {
      state.asked += 1
      const page = state.recent ?? newest(Infinity, limit)
      await state.latest
      return page
    },
    historyTrades: async ({ by, after, limit }: { by: string; after: string; limit: number }) => {
      await state.gate
      state.pages += 1
      const before = by === 'id' ? Number(after) : count - Math.ceil((NOW - Number(after) + 1) / STEP) + 1
      return newest(before, limit)
    },
  } as unknown as OkxRest
  const handlers = new Set<(push: OkxPush) => void>()
  const links = new Set<(state: OkxLinkState) => void>()
  const stream = {
    subscribe: (_topic: unknown, on: (push: OkxPush) => void) => (handlers.add(on), () => handlers.delete(on)),
    subscribers: () => handlers.size,
    resubscribe() {},
    onLink: (listener: (state: OkxLinkState) => void) => (links.add(listener), () => links.delete(listener)),
    close() {},
  } as unknown as OkxStream
  const dir = await mkdtemp(join(tmpdir(), 'kv-okx-trades-'))
  cleanups.push(() => rm(dir, { recursive: true, force: true, maxRetries: 5 }))
  const history = createServiceHistoryCache(options.archive ? dir : undefined, undefined, {
    backfill: false,
    now: () => state.now,
  })
  cleanups.push(() => history.close())
  if (options.archive) await history.trades!.set({ instruments: [BTC], days: 1 })
  const adapter = createOkxAdapter({
    rest,
    stream,
    log: () => {},
    ...(history.trades ? { trades: history.trades } : {}),
  })
  cleanups.push(() => adapter.close())
  const feed = adapter.open({ now: () => state.now, every: () => () => {} }).feed!
  return {
    adapter,
    feed,
    state,
    raw,
    subscribed: () => vi.waitFor(() => expect(handlers.size).toBeGreaterThan(0)),
    push: (...ids: number[]) => {
      for (const on of handlers) on({ kind: 'data', data: ids.map(raw) } as OkxPush)
    },
    emit: (data: OkxTrade[]) => {
      for (const on of handlers) on({ kind: 'data', data } as OkxPush)
    },
    link: (next: OkxLinkState) => {
      for (const listener of links) listener(next)
    },
  }
}

const signal = new AbortController().signal
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i)
const ids = (trades: readonly Trade[]) => trades.map((trade) => Number(trade.id))

describe('现取的逐笔不悄悄少', () => {
  it('说了从哪一刻起就翻到那一刻，不在 5000 笔停', async () => {
    const { feed } = await setup(7000)
    const start = NOW - 6500 * STEP
    expect(ids(await feed.getTrades!({ symbol: BTC, start, end: NOW, limit: 50_000, signal }))).toEqual(
      range(500, 7000),
    )
  })

  it('断线重连：补回来之前先到了实时成交，断掉的那一段照样补上、按次序发', async () => {
    const { feed, state, link, push, subscribed } = await setup(100)
    const got: Trade[] = []
    link('up')
    const stop = feed.subscribeTrades!({ symbol: BTC }, (batch) => got.push(...batch))
    await subscribed()
    push(100)
    link('down')
    state.last = 340
    let open = () => {}
    state.gate = new Promise((resolve) => (open = resolve))
    link('up')
    push(341, 342)
    expect(ids(got)).toEqual([100])
    open()
    await vi.waitFor(() => expect(ids(got)).toEqual(range(100, 342)))
    stop()
  })
})

/** 同一毫秒的几笔：实时的一条并了 count 笔，历史接口一笔一条；一笔 1 张，0.01 个币。 */
async function rig() {
  const it = await setup(100)
  const one = (id: number, count = 1): OkxTrade => ({
    ...it.raw(id),
    ts: String(NOW),
    px: '60000',
    side: 'buy',
    sz: String(count),
    count: String(count),
  })
  const got: Trade[][] = [[], []]
  it.link('up')
  const stops = got.map((list) => it.feed.subscribeTrades!({ symbol: BTC }, (batch) => list.push(...batch)))
  cleanups.push(() => stops.forEach((stop) => stop()))
  await it.subscribed()
  await vi.waitFor(() => (it.emit([one(99)]), expect(got.every((list) => list.length === 1)).toBe(true)))
  const totals = () => got.map((list) => Math.round(list.reduce((sum, trade) => sum + trade.amount, 0) * 100))
  return { ...it, one, got, totals }
}

describe('断线前后合并成交与逐笔不重复计量', () => {
  it('断线前收到并了两笔的 102，补回来的是 101、102、103 各一笔：只加 103', async () => {
    const { emit, link, one, state, totals, got } = await rig()
    emit([one(102, 2)])
    link('down')
    state.recent = [103, 102, 101, 100, 99].map((id) => one(id))
    link('up')
    await vi.waitFor(() => expect(got.map((list) => list.at(-1)!.id)).toEqual(['103', '103']))
    // 99 一张、101 与 102 两张、103 一张；100 在 101 之前，按次序早该到了，不再补。
    expect(totals()).toEqual([4, 4])
  })

  it('补的时候又推来并了三笔的 105，历史只取到它的第二笔：每一号只算一次', async () => {
    const { emit, link, one, state, totals, got } = await rig()
    link('down')
    state.recent = [104, 103, 102, 101, 100, 99].map((id) => one(id))
    link('up')
    emit([one(105, 3)])
    await vi.waitFor(() => expect(got.map((list) => list.at(-1)!.id)).toEqual(['105', '105']))
    expect(totals()).toEqual([7, 7])
  })
})

describe('补来的先到、合并成交后到', () => {
  it('补完 103、104 才推来并了三笔的 105：只加没发过的那一笔', async () => {
    const { emit, link, one, state, totals, got } = await rig()
    emit([one(102)])
    link('down')
    state.recent = [104, 103, 102, 101, 100, 99].map((id) => one(id))
    link('up')
    await vi.waitFor(() => expect(got.map((list) => list.at(-1)!.id)).toEqual(['104', '104']))
    emit([one(105, 3)])
    // 99、102、103、104、105 各一张。
    expect(totals()).toEqual([5, 5])
    expect(got[0].at(-1)).toMatchObject({ id: '105', amount: 0.01 })
  })
})

describe('补的时候又断一次', () => {
  it('第一次还没取回来就又断线重连：后来断的那段也取，一笔不漏', async () => {
    const { emit, link, one, state, totals, got } = await rig()
    emit([one(102)])
    const list = (...ids: number[]) => ids.map((id) => one(id))
    let open = () => {}
    link('down')
    state.recent = list(103, 102, 101, 100, 99)
    state.latest = new Promise((resolve) => (open = resolve))
    link('up')
    await vi.waitFor(() => expect(state.asked).toBe(2))
    emit([one(104)])
    link('down')
    link('up')
    state.recent = list(105, 104, 103, 102, 101, 100, 99)
    open()
    emit([one(106)])
    await vi.waitFor(() => expect(got.map((trades) => trades.at(-1)!.id)).toEqual(['106', '106']))
    expect(got.map(ids)).toEqual([
      [99, 102, 103, 104, 105, 106],
      [99, 102, 103, 104, 105, 106],
    ])
    expect(totals()).toEqual([6, 6])
  })

  it('后一次够不着那么早的：前一次取到的不丢', async () => {
    const { emit, link, one, state, got } = await rig()
    emit([one(102)])
    let open = () => {}
    link('down')
    state.recent = [one(103)]
    state.latest = new Promise((resolve) => (open = resolve))
    link('up')
    await vi.waitFor(() => expect(state.asked).toBe(2))
    emit([one(104)])
    link('down')
    link('up')
    state.recent = [one(105)]
    open()
    emit([one(106)])
    await vi.waitFor(() => expect(got.map((trades) => trades.at(-1)!.id)).toEqual(['106', '106']))
    for (const trades of got) expect(ids(trades)).toEqual(expect.arrayContaining([102, 103, 104, 105, 106]))
  })
})

describe('存着逐笔', () => {
  it('断线重连：实时成交马上发，缺的由存档补一次，几路订阅不各取各的', async () => {
    const { feed, state, link, push, subscribed } = await setup(100, { archive: true })
    await subscribed()
    link('up')
    push(101)
    const covered = async (start: number) =>
      (await feed.getTradeCoverage!({ symbol: BTC, start, end: state.now, signal }))!
    await vi.waitFor(async () => expect((await covered(NOW - 90 * STEP)).rest).toBe('complete'), { timeout: 5000 })
    const got: number[][] = [[], []]
    const stops = got.map((list) => feed.subscribeTrades!({ symbol: BTC }, (batch) => list.push(...ids(batch))))
    await vi.waitFor(() => (push(101), expect(got.map((list) => list.length)).toEqual([1, 1])))
    link('down')
    state.last = 4100
    state.now = NOW + 4002 * STEP
    let open = () => {}
    state.gate = new Promise((resolve) => (open = resolve))
    const before = state.pages
    link('up')
    push(4101, 4102)
    await vi.waitFor(() => expect(got).toEqual([range(4101, 4102), range(4101, 4102)].map((list) => [101, ...list])))
    expect((await covered(NOW)).rest).toBe('filling')
    open()
    await vi.waitFor(async () => expect((await covered(NOW)).rest).toBe('complete'), { timeout: 5000 })
    // 4000 笔正好 40 页，多一页是补到接缝。
    expect(state.pages - before).toBeLessThanOrEqual(41)
    // 交易所把同几笔又推了一遍：只发新的。
    push(4101, 4102, 4103)
    await vi.waitFor(() => expect(got.map((list) => list.at(-1))).toEqual([4103, 4103]))
    expect(got).toEqual([
      [101, 4101, 4102, 4103],
      [101, 4101, 4102, 4103],
    ])
    for (const stop of stops) stop()
  })

  async function filled() {
    const rig = await setup(1500, { archive: true })
    await rig.subscribed()
    rig.link('up')
    rig.push(1501)
    await vi.waitFor(
      async () =>
        expect(await rig.feed.getTradeCoverage!({ symbol: BTC, start: NOW - 1000 * STEP, end: NOW, signal })).toEqual({
          from: NOW - 1000 * STEP,
          rest: 'complete',
          gaps: [],
        }),
      { timeout: 5000 },
    )
    return rig
  }

  it('能力声明：逐笔带存档，按价位的成交能给', async () => {
    const { adapter, link } = await setup(10, { archive: true })
    expect(adapter.info().capabilities.trades).toEqual({ ok: true, archive: true })
    // 断线时存着的照样能画：不能把画着的足迹图撤掉。实时那一路断没断由订阅自己报。
    link('down')
    expect(adapter.info().capabilities.trades).toEqual({ ok: true, archive: true })
    expect(adapter.info().capabilities.volumeAtPrice).toEqual({ ok: true })
    const { adapter: without } = await setup(10)
    expect(without.info().capabilities.trades).toEqual({ ok: true })
    expect(without.info().capabilities.volumeAtPrice?.ok).toBe(false)
  })

  it('历史逐笔、足迹柱、按价位的成交都从存档出，不再向交易所要', async () => {
    const { feed, state } = await filled()
    const before = state.pages
    const start = NOW - 900 * STEP
    const trades = await feed.getTrades!({ symbol: BTC, start, end: NOW, limit: 50_000, signal })
    expect(ids(trades)).toEqual(range(600, 1500))
    const found = (await feed.getTradeBars!({ symbol: BTC, ms: 300_000, tickSize: 0.1, start, signal }))!
    expect(found.rest).toBe('complete')
    const total = found.bars.reduce((sum, bar) => sum + bar.volume, 0)
    expect(total).toBeCloseTo(901, 6)
    const rows = await feed.getVolumeAtPrice!({ symbol: BTC, start, end: NOW, group: 1, signal })
    expect(rows.map((row) => row.price)).toEqual(range(60000, 60006))
    expect(rows.reduce((sum, row) => sum + row.volume, 0)).toBeCloseTo(901, 6)
    expect(rows.reduce((sum, row) => sum + row.trades, 0)).toBe(901)
    expect(state.pages).toBe(before)
  })

  it('没有在存的品种：覆盖与足迹柱回 null，按价位的成交说明怎么加', async () => {
    const { feed } = await setup(10, { archive: true })
    const other = 'DOGEUSDT-PERP.OKX'
    expect(await feed.getTradeCoverage!({ symbol: other, start: 0, end: NOW, signal })).toBeNull()
    expect(await feed.getTradeBars!({ symbol: other, ms: 60_000, tickSize: 1, start: 0, signal })).toBeNull()
    await expect(feed.getVolumeAtPrice!({ symbol: other, start: 0, end: NOW, signal })).rejects.toThrow(other)
  })

  it('回放只看得到回放那一刻以前的', async () => {
    const { adapter } = await filled()
    const at = NOW - 600 * STEP
    const replay = adapter.replay!({ now: () => at, every: () => () => {} }).feed!
    const rows = await replay.getVolumeAtPrice!({ symbol: BTC, start: NOW - 900 * STEP, end: NOW, signal })
    expect(rows.reduce((sum, row) => sum + row.trades, 0)).toBe(301)
  })
})
