// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Bar, Trade } from '@katanaview/chart/datafeed'
import { closedBars, withHistoryReplay, type ClosedBar, type ReplayClock } from './history-replay'
import { textOf, type Text } from './wire/message'
import type { ServedFeed } from './wire/source'
import { combineBars } from './resample'
import { withResample } from './resample-feed'
import { createSimFeed, type SimClock } from './sim/sim-feed'

// 真实历史的回放包装（#394）。拿模拟市场当「交易所的历史」：墙钟钉在很久以后，它对那之前的任何时刻都是纯函数，
// 回放截出来的东西能和它的完整历史逐项对照。原生周期照币安永续（没有秒级），正在走的那根只能由已收盘的分钟柱合。

const MIN = 60_000
const HOUR = 60 * MIN
const SIM1 = 'SIM1USDT-PERP.SIM'
const WALL = Date.UTC(2026, 9, 20, 0, 0, 0)
const at = (text: string) => Date.parse(`${text}Z`)
const signal = () => new AbortController().signal
const PERP_FRAMES = ['M1', 'M3', 'M5', 'M15', 'M30', 'H1', 'H2', 'H4', 'H6', 'H8', 'H12', 'D', 'W', 'MN']

/** 交易所的历史：墙钟钉在 WALL 的模拟市场，只给 PERP_FRAMES 这些原生周期（别的合出来）。 */
const wallClock: SimClock = { now: () => WALL, every: () => () => {} }
const history: ServedFeed = withResample(createSimFeed(wallClock), { native: () => PERP_FRAMES })

/** 手动拨的回放时钟：tick() 跑一遍登记着的定时。 */
function manualClock(start: number) {
  let time = start
  const ticks = new Set<() => void>()
  const clock: ReplayClock = {
    now: () => time,
    every: (_ms, tick) => {
      ticks.add(tick)
      return () => void ticks.delete(tick)
    },
  }
  return {
    clock,
    set(next: number) {
      time = next
      for (const tick of ticks) tick()
    },
  }
}

const settle = async () => {
  for (let index = 0; index < 50; index += 1) await new Promise((resolve) => setTimeout(resolve, 0))
}

const replayAt = (time: number, options: Partial<Parameters<typeof withHistoryReplay>[2]> = {}) =>
  withHistoryReplay(history, manualClock(time).clock, { finest: () => 'M1', wall: () => WALL, ...options })

const full = (interval: string, start: number, end: number) =>
  history.getBars({ symbol: SIM1, interval, start, end, limit: 10_000, signal: signal() })

describe('withHistoryReplay：K 线截在回放时刻', () => {
  it('已收盘的柱照原样给，正在走的那根只由回放时刻之前收盘的分钟柱合成', async () => {
    const time = at('2026-10-10T10:30:00')
    const bars = await replayAt(time).getBars({ symbol: SIM1, interval: 'H1', limit: 5, signal: signal() })
    const expected = await full('H1', at('2026-10-10T06:00:00'), at('2026-10-10T09:00:00'))
    expect(bars.slice(0, 4)).toEqual(expected)
    const minutes = await full('M1', at('2026-10-10T10:00:00'), at('2026-10-10T10:29:00'))
    expect(minutes).toHaveLength(30)
    expect(bars[4]).toEqual(combineBars(at('2026-10-10T10:00:00'), minutes))
    // 功能在不在：整根小时柱（含回放时刻之后的价格）和截出来的不一样。
    const whole = (await full('H1', at('2026-10-10T10:00:00'), at('2026-10-10T10:00:00')))[0]
    expect(bars[4]).not.toEqual(whole)
  })

  it('回放时刻正好在整点：这一小时只露开盘价，量为 0', async () => {
    const bars = await replayAt(at('2026-10-10T10:00:00')).getBars({
      symbol: SIM1,
      interval: 'H1',
      limit: 2,
      signal: signal(),
    })
    const whole = await full('H1', at('2026-10-10T09:00:00'), at('2026-10-10T10:00:00'))
    expect(bars[0]).toEqual(whole[0])
    const { open } = whole[1]
    expect(bars[1]).toEqual({ time: whole[1].time, open, high: open, low: open, close: open, volume: 0, buyVolume: 0 })
  })

  it('最细的周期本身：正在走的那一分钟只露开盘价', async () => {
    const bars = await replayAt(at('2026-10-10T10:30:30')).getBars({
      symbol: SIM1,
      interval: 'M1',
      limit: 2,
      signal: signal(),
    })
    const whole = await full('M1', at('2026-10-10T10:29:00'), at('2026-10-10T10:30:00'))
    expect(bars[0]).toEqual(whole[0])
    expect(bars[1]).toMatchObject({ time: at('2026-10-10T10:30:00'), high: whole[1].open, low: whole[1].open })
  })

  it('日线正在走的那根：整小时用小时柱、剩下的用分钟柱，和全用分钟柱合的一样', async () => {
    const bars = await replayAt(at('2026-10-10T13:25:00')).getBars({
      symbol: SIM1,
      interval: 'D',
      limit: 1,
      signal: signal(),
    })
    const minutes = await full('M1', at('2026-10-10T00:00:00'), at('2026-10-10T13:24:00'))
    const expected = combineBars(at('2026-10-10T00:00:00'), minutes)
    expect({ ...bars[0], volume: 0, buyVolume: 0 }).toEqual({ ...expected, volume: 0, buyVolume: 0 })
    expect(bars[0].volume).toBeCloseTo(expected.volume, 6)
  })

  it('要的范围整个在回放时刻之后：一根都没有', async () => {
    const bars = await replayAt(at('2026-10-10T10:00:00')).getBars({
      symbol: SIM1,
      interval: 'M1',
      start: at('2026-10-10T11:00:00'),
      limit: 10,
      signal: signal(),
    })
    expect(bars).toEqual([])
  })

  it('订阅：回放往前走，推出来的每根都不晚于回放时刻，最后一根就是那一刻 getBars 的最后一根', async () => {
    const replay = manualClock(at('2026-10-10T10:00:00'))
    const feed = withHistoryReplay(history, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const pushed: Bar[] = []
    const stop = feed.subscribeBars({ symbol: SIM1, interval: 'M5' }, (bar) => pushed.push(bar))
    await settle()
    for (const minute of [1, 2, 3, 7, 12]) {
      replay.set(at('2026-10-10T10:00:00') + minute * MIN)
      await settle()
    }
    stop()
    const now = at('2026-10-10T10:12:00')
    expect(pushed.every((bar) => bar.time <= now)).toBe(true)
    const expected = await feed.getBars({ symbol: SIM1, interval: 'M5', limit: 1, signal: signal() })
    expect(pushed[pushed.length - 1]).toEqual(expected[0])
    expect(new Set(pushed.map((bar) => bar.time))).toEqual(
      new Set([at('2026-10-10T10:00:00'), at('2026-10-10T10:05:00'), at('2026-10-10T10:10:00')]),
    )
  })
})

describe('withHistoryReplay：逐笔', () => {
  it('取历史：截在回放时刻', async () => {
    const time = at('2026-10-10T10:00:00')
    const trades = await replayAt(time).getTrades!({
      symbol: SIM1,
      start: time - MIN,
      end: time + HOUR,
      limit: Infinity,
      signal: signal(),
    })
    expect(trades.length).toBeGreaterThan(0)
    expect(trades[trades.length - 1].time).toBeLessThanOrEqual(time)
  })

  it('数据源给不了这一刻的逐笔：报数据源给的原因', async () => {
    const replay = replayAt(at('2026-10-10T10:00:00'), {
      tradesFrom: () => ({ time: at('2026-10-15T00:00:00'), text: '只能取最近 48 小时' }),
    })
    await expect(replay.getTrades!({ symbol: SIM1, limit: 10, signal: signal() })).rejects.toThrow('只能取最近 48 小时')
  })

  it('订阅：按回放时钟推，跟完整历史逐笔相等，不重不漏（时间窗会伸缩）', async () => {
    const start = at('2026-10-10T10:00:00')
    const replay = manualClock(start)
    const feed = withHistoryReplay(history, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const got: Trade[] = []
    const stop = feed.subscribeTrades!({ symbol: SIM1 }, (trades) => got.push(...trades))
    await settle()
    for (const seconds of [1, 5, 30, 90, 240, 241, 600]) {
      replay.set(start + seconds * 1000)
      await settle()
    }
    stop()
    const expected = await history.getTrades!({
      symbol: SIM1,
      start: start + 1,
      end: start + 600_000,
      limit: Infinity,
      signal: signal(),
    })
    expect(expected.length).toBeGreaterThan(5000)
    expect(got.map((trade) => trade.id)).toEqual(expected.map((trade) => trade.id))
  })

  it('订阅：推完以后在后台往前预取 5 分钟的逐笔（回放还没走到那里就已经读了），推出来的照样截在回放时刻', async () => {
    const start = at('2026-10-10T10:00:00')
    const replay = manualClock(start)
    let furthest = 0
    const counted: ServedFeed = {
      ...history,
      getTrades: (request) => {
        furthest = Math.max(furthest, request.end ?? 0)
        return history.getTrades!(request)
      },
    }
    const feed = withHistoryReplay(counted, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const got: Trade[] = []
    const stop = feed.subscribeTrades!({ symbol: SIM1 }, (trades) => got.push(...trades))
    replay.set(start + 1000)
    await settle()
    for (let index = 0; index < 20 && furthest < start + 1000 + 5 * MIN; index += 1) await settle()
    stop()
    // 预取到回放时刻之后 5 分钟（时间窗会多读一点）；回放时钟一步都没动
    expect(furthest).toBeGreaterThanOrEqual(start + 1000 + 5 * MIN)
    expect(got.length).toBeGreaterThan(0)
    expect(got.every((trade) => trade.time > start && trade.time <= start + 1000)).toBe(true)
  })

  it('订阅：回放一下跳过 10 分钟换代时，上一代还在路上的预取一并取消，请求不跨代堆起来', async () => {
    const start = at('2026-10-10T10:00:00')
    const replay = manualClock(start)
    let now = start
    // 回放时刻以内的照常给；之后的（预取）一直挂着，直到被取消。
    const pending: AbortSignal[] = []
    const slow: ServedFeed = {
      ...history,
      getTrades: (request) => {
        if ((request.start ?? 0) <= now) return history.getTrades!(request)
        pending.push(request.signal!)
        return new Promise((_resolve, reject) =>
          request.signal!.addEventListener('abort', () => reject(request.signal!.reason), { once: true }),
        )
      },
    }
    const feed = withHistoryReplay(slow, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const stop = feed.subscribeTrades!({ symbol: SIM1 }, () => {})
    for (const step of [1000, 30 * MIN, 60 * MIN, 90 * MIN]) {
      now = start + step
      replay.set(now)
      await settle()
    }
    expect(pending.length).toBeGreaterThanOrEqual(3)
    // 功能在不在：不取消的话前几代的预取都还挂着。
    expect(pending.filter((item) => !item.aborted)).toHaveLength(1)
    stop()
    expect(pending.every((item) => item.aborted)).toBe(true)
  })

  it('撮合用的订阅（every）：一下跳过一个多小时也一笔不少；没跟上时说一声，跟上了收回', async () => {
    const start = at('2026-10-10T10:00:00')
    const replay = manualClock(start)
    const feed = withHistoryReplay(history, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const got: Trade[] = []
    const said: (string | null)[] = []
    const stop = feed.subscribeTrades!(
      { symbol: SIM1, every: true },
      (trades) => got.push(...trades),
      (_live, message) => said.push(message === undefined ? null : textOf(message)),
    )
    replay.set(start + 70 * MIN)
    replay.set(start + 90 * MIN)
    expect(said).toEqual(['正在取逐笔，还没跟上回放时刻'])
    await vi.waitFor(() => expect(said.at(-1)).toBeNull())
    stop()
    const whole = await history.getTrades!({
      symbol: SIM1,
      start: start + 1,
      end: start + 90 * MIN,
      limit: 1_000_000,
      signal: signal(),
    })
    expect(got.map((trade) => trade.id)).toEqual(whole.map((trade) => trade.id))
  })

  it('撮合用的 K 线订阅（every）：一下跳过两千多根也一根不少；这一刻没有 K 线时说出来', async () => {
    const start = at('2026-10-01T10:00:00')
    const replay = manualClock(start)
    /** 这一刻以后交易所停了。 */
    const halt = start + 2500 * MIN
    const halted: ServedFeed = {
      ...history,
      getBars: async (request) => (await history.getBars(request)).filter((bar) => bar.time < halt),
    }
    const feed = withHistoryReplay(halted, replay.clock, { finest: () => 'M1', wall: () => WALL })
    const got: ClosedBar[] = []
    const said: (string | null)[] = []
    const stop = feed.subscribeBars(
      { symbol: SIM1, interval: 'M1', every: true },
      closedBars('M1', (bars) => got.push(...bars)),
      (_live, message) => said.push(message === undefined ? null : textOf(message)),
    )
    await settle()
    replay.set(start + 2400 * MIN)
    await settle()
    expect(got.map((bar) => bar.time)).toEqual(Array.from({ length: 2400 }, (_, i) => start + i * MIN))
    expect(said).toEqual([null])
    replay.set(start + 2600 * MIN)
    await settle()
    stop()
    expect(said).toEqual([null, '回放时刻这里没有 K 线'])
    expect(got.every((bar) => bar.end <= start + 2600 * MIN)).toBe(true)
  })

  it('订阅：回放走进数据源能取的区间之前报原因，走进去以后接着推', async () => {
    const start = at('2026-10-10T10:00:00')
    const replay = manualClock(start)
    const feed = withHistoryReplay(history, replay.clock, {
      finest: () => 'M1',
      wall: () => WALL,
      tradesFrom: () => ({ time: start + 60_000, text: '只能取最近 48 小时' }),
    })
    const statuses: [boolean, Text | undefined][] = []
    const got: Trade[] = []
    const stop = feed.subscribeTrades!(
      { symbol: SIM1 },
      (trades) => got.push(...trades),
      (live, message) => statuses.push([live, message]),
    )
    replay.set(start + 30_000)
    await settle()
    expect(statuses.map(([live, message]) => [live, message === undefined ? undefined : textOf(message)])).toEqual([
      [false, '只能取最近 48 小时'],
    ])
    expect(got).toEqual([])
    replay.set(start + 90_000)
    await settle()
    stop()
    expect(statuses[statuses.length - 1]).toEqual([true, undefined])
    expect(got.length).toBeGreaterThan(0)
    expect(got.every((trade) => trade.time >= start + 60_000 && trade.time <= start + 90_000)).toBe(true)
  })

  it('交易所没有的（订单簿、强平）回放里不给', () => {
    const replay = replayAt(at('2026-10-10T10:00:00'))
    expect(replay.subscribeDepth).toBeUndefined()
    expect(replay.subscribeLiquidations).toBeUndefined()
    expect(replay.getDepthHistory).toBeUndefined()
  })
})

describe('closedBars：只交已经收盘的 K 线', () => {
  const bar = (time: number, close: number): Bar => ({ time, open: 1, high: 2, low: 0.5, close, volume: 3 })
  it('正在走的那一根反复推不交；后一根出现时交前一根的最后样子，收盘时刻是开盘加周期', () => {
    const out: ClosedBar[] = []
    const onBar = closedBars('M1', (bars) => out.push(...bars))
    onBar(bar(0, 1))
    onBar(bar(0, 1.5))
    expect(out).toEqual([])
    onBar(bar(60_000, 1))
    expect(out).toEqual([{ time: 0, end: 60_000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 3 }])
    // 更早的（乱序）不理
    onBar(bar(0, 9))
    expect(out).toHaveLength(1)
  })
  it('不定长的周期不收', () => {
    expect(() => closedBars('MN', () => {})).toThrow()
  })
})
