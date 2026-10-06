import { describe, expect, it } from 'vitest'
import type { Bar, DepthLevel, DepthUpdate, Trade } from '@katanaview/chart'
import { simDepth } from './depth'
import { createSimFeed, loadSimDirectory, type SimClock } from './sim-feed'
import { simInstrumentByRef } from './sim-market'
import { simTrades } from './trades'

const START = Date.UTC(2026, 9, 6, 12, 34, 56, 500)
const SIM1 = 'SIM1USDT.P@sim'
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
      return () => { ticks.delete(tick) }
    },
  }
  return { clock, advance(ms: number) { now += ms; for (const tick of ticks) tick() }, active: () => ticks.size }
}

describe('模拟数据源', () => {
  it('按 Datafeed 接口取历史；不认识的品种报错', async () => {
    const { clock } = manualClock(START)
    const feed = createSimFeed(clock)
    const bars = await feed.getBars({ symbol: SIM1, interval: 'M5', limit: 10, signal: signal() })
    expect(bars).toHaveLength(10)
    await expect(feed.getBars({ symbol: 'BTCUSDT@binance', interval: 'M5', limit: 10, signal: new AbortController().signal })).rejects.toThrow('不是模拟品种')
  })

  it('已经取消的请求不算', async () => {
    const abort = new AbortController()
    abort.abort()
    await expect(createSimFeed(manualClock(START).clock).getBars({ symbol: 'SIM1USDT.P@sim', interval: 'M5', limit: 10, signal: abort.signal })).rejects.toThrow()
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
    const stop = createSimFeed(clock).subscribeBars({ symbol: 'SIM2USDT.P@sim', interval: 'M1' }, (bar) => received.push(bar), (live) => statuses.push(live))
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

  it('逐笔历史：按时间段取；取消的请求会抛出', async () => {
    const feed = createSimFeed(manualClock(START).clock)
    const trades = await feed.getTrades!({ symbol: SIM1, end: START - 1000, limit: 300, signal: signal() })
    expect(trades).toEqual(simTrades(SIM_INSTRUMENT(SIM1), { end: START - 1000, limit: 300, now: START }))
    const abort = new AbortController()
    abort.abort()
    await expect(feed.getTrades!({ symbol: SIM1, limit: 10, signal: abort.signal })).rejects.toThrow()
  })

  it('实时逐笔：订阅之后的成交按批推，接起来不重不漏；退订后停表', () => {
    const { clock, advance, active } = manualClock(START)
    const batches: Trade[][] = []
    const statuses: boolean[] = []
    const stop = createSimFeed(clock).subscribeTrades!({ symbol: SIM1 }, (trades) => batches.push(trades), (live) => statuses.push(live))
    expect(statuses).toEqual([true])
    expect(batches).toHaveLength(0)
    for (let i = 0; i < 30; i += 1) advance(100)
    expect(batches.length).toBeGreaterThan(10)
    expect(batches.flat()).toEqual(simTrades(SIM_INSTRUMENT(SIM1), { start: START + 1, end: START + 3000, limit: Infinity, now: START + 3000 }))
    stop()
    expect(active()).toBe(0)
  })

  it('实时盘口：先推整本，之后推增量；叠起来正好是当下那一本', () => {
    const { clock, advance, active } = manualClock(START)
    const updates: DepthUpdate[] = []
    const stop = createSimFeed(clock).subscribeDepth!({ symbol: SIM1 }, (update) => updates.push(update))
    expect(updates).toHaveLength(1)
    expect(updates[0].snapshot).toBe(true)
    for (let i = 0; i < 20; i += 1) advance(100)
    expect(updates.length).toBeGreaterThan(10)
    expect(updates.slice(1).every((update) => !update.snapshot)).toBe(true)
    expect(updates.slice(1).some((update) => [...update.bids, ...update.asks].some((level) => level.amount === 0))).toBe(true)
    const book = replay(updates)
    const expected = simDepth(SIM_INSTRUMENT(SIM1), START + 2000)
    expect(book.bids).toEqual(asMap(expected.bids))
    expect(book.asks).toEqual(asMap(expected.asks))
    stop()
    expect(active()).toBe(0)
  })

  it('目录：4 个模拟品种，每个都有 24 小时行情；品种里不带模型参数', () => {
    const { instruments, quotes } = loadSimDirectory({ now: () => START })
    expect(instruments.map((item) => item.ref)).toEqual(['SIM1USDT.P@sim', 'SIM2USDT.P@sim', 'SIM3USDT@sim', 'SIM4USDT@sim'])
    expect(instruments.every((item) => !('sim' in item))).toBe(true)
    expect([...quotes.keys()]).toEqual(instruments.map((item) => item.ref))
  })
})
