// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import type { Bar, DepthLevel, DepthUpdate, PriceVolume, Trade } from '@katanaview/chart/datafeed'
import { simDepth } from './depth'
import { createSimFeed, loadSimDirectory, subscribeSimQuotes, type SimClock } from './sim-feed'
import { SIM_EPOCH } from './minute'
import { simInstrumentByRef } from './sim-market'
import { simTrades } from './trades'

const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const SIM1 = 'SIM1USDT-PERP.SIM'
const signal = () => new AbortController().signal

/** 照接口约定（整本即重置、绝对量覆盖、0 删掉）把更新叠成一本。 */
function replay(updates: readonly DepthUpdate[]) {
  const bids = new Map<number, number>()
  const asks = new Map<number, number>()
  const merge = (side: Map<number, number>, levels: readonly DepthLevel[]) => {
    for (const { price, amount } of levels) {
      if (amount > 0) side.set(price, amount)
      else side.delete(price)
    }
  }
  for (const update of updates) {
    if (update.snapshot) {
      bids.clear()
      asks.clear()
    }
    merge(bids, update.bids)
    merge(asks, update.asks)
  }
  return { bids, asks }
}

const SIM_INSTRUMENT = (ref: string) => simInstrumentByRef(ref)!
const asMap = (levels: readonly DepthLevel[]) => new Map(levels.map((level) => [level.price, level.amount]))

function manualClock(start: number) {
  let now = start
  const ticks = new Set<() => void>()
  const clock: SimClock = {
    now: () => now,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => {
        ticks.delete(tick)
      }
    },
  }
  return {
    clock,
    advance(ms: number) {
      now += ms
      for (const tick of ticks) tick()
    },
    active: () => ticks.size,
  }
}

describe('模拟数据源', () => {
  it('按 Datafeed 接口取历史；不认识的品种报错', async () => {
    const { clock } = manualClock(START)
    const feed = createSimFeed(clock)
    const bars = await feed.getBars({ symbol: SIM1, interval: 'M5', limit: 10, signal: signal() })
    expect(bars).toHaveLength(10)
    await expect(
      feed.getBars({ symbol: 'BTCUSDT.BINANCE', interval: 'M5', limit: 10, signal: new AbortController().signal }),
    ).rejects.toThrow('不是模拟品种')
  })

  it('已经取消的请求不算', async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(
      createSimFeed(manualClock(START).clock).getBars({
        symbol: 'SIM1USDT-PERP.SIM',
        interval: 'M5',
        limit: 10,
        signal: abort.signal,
      }),
    ).rejects.toThrow()
  })

  it('按时间段取 K 线：只要开盘时间在 [start, end] 里的', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const start = START - 3_600_000
    const end = START - 1_800_000
    // start、end 都落在分钟中间：开盘时间在里面的是 11:35 到 12:04 这 30 根。
    const bars = await feed.getBars({ symbol: SIM1, interval: 'M1', start, end, limit: 1000, signal: signal() })
    expect(bars).toHaveLength(30)
    expect(bars[0].time).toBeGreaterThanOrEqual(start)
    expect(bars.at(-1)!.time).toBeLessThanOrEqual(end)
  })

  it('实时 K 线：订阅时先推当前那根，有成交就推更新，没变不推；退订后停表', () => {
    const { clock, advance, active } = manualClock(START)
    const received: Bar[] = []
    const statuses: boolean[] = []
    const stop = createSimFeed(clock).subscribeBars(
      { symbol: 'SIM2USDT-PERP.SIM', interval: 'M1' },
      (bar) => received.push(bar),
      (live) => statuses.push(live),
    )
    expect(statuses).toEqual([true])
    expect(received).toHaveLength(1)
    advance(0)
    expect(received).toHaveLength(1)
    advance(1000)
    expect(received).toHaveLength(2)
    expect(received[1].time).toBe(received[0].time)
    expect(received[1].volume).toBeGreaterThan(received[0].volume)
    advance(4000)
    expect(received.at(-1)!.time).toBe(received[0].time + 60_000)
    stop()
    expect(active()).toBe(0)
  })

  it('实时 K 线：时钟一下走过好几根（回放一步跳几根）时，中间的每一根都推，按时间先后，不漏', () => {
    const { clock, advance } = manualClock(Date.UTC(2026, 9, 6, 12, 34, 0))
    const received: Bar[] = []
    createSimFeed(clock).subscribeBars({ symbol: SIM1, interval: 'M1' }, (bar) => received.push(bar))
    const first = received[0].time
    advance(3 * 60_000)
    // 上一根最后的样子、中间两根、现在这一根。
    const fresh = received.slice(1).map((bar) => bar.time)
    expect(fresh).toEqual([first, first + 60_000, first + 120_000, first + 180_000])
    // 中间走完的那几根是完整的一分钟，跟直接取历史的一样。
    const history = createSimFeed(clock).getBars({ symbol: SIM1, interval: 'M1', limit: 4, signal: signal() })
    return history.then((bars) => {
      for (const bar of received.slice(2, 4)) expect(bar).toEqual(bars.find((item) => item.time === bar.time))
    })
  })

  it('实时逐笔：时钟一下跳得很远时，只补推最近十分钟的成交，不一次算出几十万笔', () => {
    const { clock, advance } = manualClock(START)
    const batches: Trade[][] = []
    createSimFeed(clock).subscribeTrades!({ symbol: SIM1 }, (trades) => batches.push(trades))
    advance(3_600_000)
    const pushed = batches.flat()
    expect(pushed.length).toBeGreaterThan(0)
    expect(pushed[0].time).toBeGreaterThanOrEqual(START + 3_600_000 - 600_000)
    expect(pushed.at(-1)!.time).toBeLessThanOrEqual(START + 3_600_000)
  })

  it('逐笔历史：按时间段取；取消的请求会抛出', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const trades = await feed.getTrades!({ symbol: SIM1, end: START - 1000, limit: 300, signal: signal() })
    expect(trades).toEqual(simTrades(SIM_INSTRUMENT(SIM1), { end: START - 1000, limit: 300, now: START }))
    const abort = new AbortController()
    abort.abort()
    await expect(feed.getTrades!({ symbol: SIM1, limit: 10, signal: abort.signal })).rejects.toThrow()
  })

  it('历史逐笔按模拟起点和当前时钟证明闭区间，不要求订阅或逐笔存档', async () => {
    const { clock, advance, active } = manualClock(SIM_EPOCH + 1000)
    const feed = createSimFeed(clock)
    const coverage = (start: number, end: number) =>
      feed.getTradeCoverage!({ symbol: SIM1, start, end, signal: signal() })
    expect(feed.getTradeBars).toBeUndefined()
    const now = clock.now()
    expect(await coverage(SIM_EPOCH, now)).toEqual({ from: SIM_EPOCH, rest: 'complete', gaps: [] })
    expect(await coverage(now, now)).toEqual({ from: now, rest: 'complete', gaps: [] })
    expect(await coverage(SIM_EPOCH - 1, now)).toEqual({ from: SIM_EPOCH, rest: 'end', gaps: [] })
    expect(await coverage(SIM_EPOCH - 2, SIM_EPOCH - 1)).toEqual({ from: SIM_EPOCH, rest: 'end', gaps: [] })
    expect(await coverage(now, now + 1)).toBeNull()
    advance(1)
    expect(await coverage(now, now + 1)).toEqual({ from: now, rest: 'complete', gaps: [] })
    const trades = await feed.getTrades!({
      symbol: SIM1,
      start: SIM_EPOCH,
      end: now,
      limit: Infinity,
      signal: signal(),
    })
    expect(trades[0].time).toBe(SIM_EPOCH)
    expect(trades.at(-1)?.time).toBe(now)
    expect(active()).toBe(0)
  })

  it('逐笔覆盖不为非法时段、未知品种或未到模拟起点的时钟作证，取消直接中止', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const query = { symbol: SIM1, start: START - 10, end: START, signal: signal() }
    for (const patch of [
      { start: START + 1 },
      { start: 1.1 },
      { end: Number.NaN },
      { start: -Infinity },
      { symbol: 'BTCUSDT.BINANCE' },
    ]) {
      expect(await feed.getTradeCoverage!({ ...query, ...patch })).toBeNull()
    }
    const before = createSimFeed(manualClock(SIM_EPOCH - 1).clock)
    expect(await before.getTradeCoverage!({ ...query, start: 0, end: SIM_EPOCH - 1 })).toBeNull()
    const controller = new AbortController()
    controller.abort()
    await expect(feed.getTradeCoverage!({ ...query, signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
  })

  it('实时逐笔：订阅之后的成交按批推，接起来不重不漏；退订后停表', () => {
    const { clock, advance, active } = manualClock(START)
    const batches: Trade[][] = []
    const statuses: boolean[] = []
    const stop = createSimFeed(clock).subscribeTrades!(
      { symbol: SIM1 },
      (trades) => batches.push(trades),
      (live) => statuses.push(live),
    )
    expect(statuses).toEqual([true])
    expect(batches).toHaveLength(0)
    for (let i = 0; i < 30; i += 1) advance(100)
    expect(batches.length).toBeGreaterThan(10)
    expect(batches.flat()).toEqual(
      simTrades(SIM_INSTRUMENT(SIM1), { start: START + 1, end: START + 3000, limit: Infinity, now: START + 3000 }),
    )
    stop()
    expect(active()).toBe(0)
  })

  it('实时订单簿：先推整本，之后推增量；叠起来正好是当下那一本', () => {
    const { clock, advance, active } = manualClock(START)
    const updates: DepthUpdate[] = []
    const stop = createSimFeed(clock).subscribeDepth!({ symbol: SIM1 }, (update) => updates.push(update))
    expect(updates).toHaveLength(1)
    expect(updates[0].snapshot).toBe(true)
    for (let i = 0; i < 20; i += 1) advance(100)
    expect(updates.length).toBeGreaterThan(10)
    expect(updates.slice(1).every((update) => !update.snapshot)).toBe(true)
    expect(
      updates.slice(1).some((update) => [...update.bids, ...update.asks].some((level) => level.amount === 0)),
    ).toBe(true)
    const book = replay(updates)
    const expected = simDepth(SIM_INSTRUMENT(SIM1), START + 2000)
    expect(book.bids).toEqual(asMap(expected.bids))
    expect(book.asks).toEqual(asMap(expected.asks))
    stop()
    expect(active()).toBe(0)
  })

  it('目录：4 个加密模拟品种加 6 个模拟 A 股与 1 个模拟 ETF，每个都有行情；品种里不带模型参数', () => {
    const { instruments, quotes } = loadSimDirectory({ now: () => START })
    expect(instruments.map((item) => item.ref)).toEqual([
      'SIM1USDT-PERP.SIM',
      'SIM2USDT-PERP.SIM',
      'SIM3USDT.SIM',
      'SIM4USDT.SIM',
      '605990.XSHG',
      '004998.XSHE',
      '309790.XSHE',
      '689990.XSHG',
      '920999.BJSE',
      '004997.XSHE',
      '589990.XSHG',
    ])
    expect(instruments.every((item) => !('sim' in item))).toBe(true)
    expect([...quotes.keys()]).toEqual(instruments.map((item) => item.ref))
  })

  it('实时行情：订阅时先推一次，之后每秒一次，跟目录里同一刻的一样；不认识的品种跳过，退订后不再推', () => {
    const { clock, advance, active } = manualClock(START)
    const pushes: Map<string, unknown>[] = []
    const stop = subscribeSimQuotes([SIM1, 'BTCUSDT.BINANCE'], (quotes) => pushes.push(quotes), clock)
    expect(pushes).toHaveLength(1)
    expect([...pushes[0].keys()]).toEqual([SIM1])
    advance(1000)
    expect(pushes[1].get(SIM1)).toEqual(loadSimDirectory({ now: () => START + 1000 }).quotes.get(SIM1))
    stop()
    expect(active()).toBe(0)
    expect(subscribeSimQuotes(['BTCUSDT.BINANCE'], () => {}, clock)).toBeTypeOf('function')
    expect(active()).toBe(0)
  })

  it('订单簿历史：从 start 起每 step 一本，不过 end 也不过现在；每本就是那一刻的整本按桶合并、每侧截 depth 个桶', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const instrument = SIM_INSTRUMENT(SIM1)
    const start = START - 60_000
    const snapshots = await feed.getDepthHistory!({
      symbol: SIM1,
      start,
      end: START + 60_000,
      step: 2500,
      group: 0.5,
      depth: 40,
      signal: signal(),
    })
    expect(snapshots.map((snapshot) => snapshot.time)).toEqual(Array.from({ length: 25 }, (_, i) => start + i * 2500))
    for (const snapshot of snapshots) {
      // group 0.5 美元 = 5 个最小价位。
      const { bids, asks } = simDepth(instrument, snapshot.time, 5, 40)
      expect(snapshot).toEqual({ time: snapshot.time, bids, asks })
      expect(snapshot.bids.length).toBeGreaterThan(30)
      expect(snapshot.bids[0].price - snapshot.bids.at(-1)!.price).toBeLessThan(40 * 0.5)
      expect(snapshot.asks.at(-1)!.price - snapshot.asks[0].price).toBeLessThan(40 * 0.5)
      expect(snapshot.bids.every((level) => Number.isInteger(Math.round(level.price * 10) / 5))).toBe(true)
    }
  })

  it('订单簿历史：不给 group、depth 就按最小价位、每侧 400 个价位；起点之前的那几本是空的；取消的请求会抛出', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const [snapshot] = await feed.getDepthHistory!({
      symbol: SIM1,
      start: START - 1000,
      end: START - 1000,
      step: 1000,
      signal: signal(),
    })
    expect(snapshot).toEqual({ time: START - 1000, ...simDepth(SIM_INSTRUMENT(SIM1), START - 1000, 1, 400) })
    expect(snapshot.asks.at(-1)!.price - snapshot.asks[0].price).toBeLessThan(40)
    const early = await feed.getDepthHistory!({
      symbol: SIM1,
      start: SIM_EPOCH - 2000,
      end: SIM_EPOCH,
      step: 1000,
      signal: signal(),
    })
    expect(early.map((item) => item.bids.length + item.asks.length)).toEqual([0, 0, expect.any(Number)])
    expect(early[2].bids.length).toBeGreaterThan(0)
    const abort = new AbortController()
    const pending = feed.getDepthHistory!({
      symbol: SIM1,
      start: START - 600_000,
      end: START,
      step: 1000,
      signal: abort.signal,
    })
    abort.abort()
    await expect(pending).rejects.toThrow()
  })

  it('按价位汇总：就是把这段时间的逐笔按桶加起来；价格升序，量 = 主动买 + 主动卖；再查一次结果一样', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const instrument = SIM_INSTRUMENT(SIM1)
    // 两头都落在分钟中间，中间有整分钟：现算与备忘两条路都走到。
    const start = START - 200_500
    const end = START - 12_345
    const rows = await feed.getVolumeAtPrice!({ symbol: SIM1, start, end, group: 2, signal: signal() })
    const expected = new Map<number, PriceVolume>()
    for (const trade of simTrades(instrument, { start, end, limit: Infinity, now: START })) {
      const price = Math.floor(Math.round(trade.price * 10) / 20) * 2
      const row = expected.get(price) ?? { price, volume: 0, trades: 0, buyVolume: 0, sellVolume: 0 }
      row.volume += trade.amount
      row.trades += 1
      if (trade.side === 'buy') row.buyVolume += trade.amount
      else row.sellVolume += trade.amount
      expected.set(price, row)
    }
    expect(rows.map((row) => row.price)).toEqual([...expected.keys()].sort((a, b) => a - b))
    for (const row of rows) {
      const want = expected.get(row.price)!
      expect(row.trades).toBe(want.trades)
      for (const key of ['volume', 'buyVolume', 'sellVolume'] as const) expect(row[key]).toBeCloseTo(want[key], 9)
      expect(row.volume).toBeCloseTo(row.buyVolume + row.sellVolume, 9)
    }
    expect(await feed.getVolumeAtPrice!({ symbol: SIM1, start, end, group: 2, signal: signal() })).toEqual(rows)
  })

  it('按价位汇总：不给 group 就按最小价位；不过现在；取消的请求会抛出', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const rows = await feed.getVolumeAtPrice!({
      symbol: SIM1,
      start: START - 5000,
      end: START + 60_000,
      signal: signal(),
    })
    const trades = simTrades(SIM_INSTRUMENT(SIM1), { start: START - 5000, limit: Infinity, now: START })
    expect(rows.reduce((sum, row) => sum + row.trades, 0)).toBe(trades.length)
    expect(new Set(rows.map((row) => row.price))).toEqual(new Set(trades.map((trade) => trade.price)))
    const abort = new AbortController()
    abort.abort()
    await expect(
      feed.getVolumeAtPrice!({ symbol: SIM1, start: START - 5000, end: START, signal: abort.signal }),
    ).rejects.toThrow()
  })
})
