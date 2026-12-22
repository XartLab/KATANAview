// SPDX-License-Identifier: AGPL-3.0-only
// 用户源只声明了较细的 K 线周期（DEMO_YAML 只有 ohlcv-1m）时，图表要的较粗周期由桥从它合成（2026-11-22 用户定，照 TradingView 与 Databento 的重采样）。
// 合成本身（pickBase、桶、逐根相等）在市场包的 resample-feed.test.ts 里测；这里测的是用户源接上了它：金样例、桶边界、
// 实时走动中的那一根、合不出来时的报错。假交易所（每分钟一根，形状见 exchange-fixture 的 barAt）与手动拨的钟，不连外网。
import { describe, expect, it, vi } from 'vite-plus/test'
import type { Bar } from '@katanaview/market/wire/datafeed'
import type { ServiceClock } from '@katanaview/market/wire/clock'
import { textOf, type Text } from '@katanaview/market/wire/message'
import { parseConfig } from './config.ts'
import { DEMO_YAML, FIRST_BAR, MINUTE, createFakeExchange } from './exchange-fixture.ts'
import { customAdapter } from './sources.ts'

const ID = 'BTCUSDT.DEMOEX'
const signal = new AbortController().signal

/** 手动拨的钟：every 登记的轮询在拨过它的间隔时触发。 */
function manualClock(start: number) {
  let now = start
  const timers = new Set<{ every: number; due: number; tick: () => void }>()
  const clock: ServiceClock = {
    now: () => now,
    every: (every, tick) => {
      const timer = { every, due: now + every, tick }
      timers.add(timer)
      return () => void timers.delete(timer)
    },
  }
  return {
    clock,
    advance(ms: number) {
      now += ms
      for (const timer of timers)
        while (timers.has(timer) && timer.due <= now) {
          timer.due += timer.every
          timer.tick()
        }
    },
  }
}

function open(text = DEMO_YAML, at = FIRST_BAR + 180 * MINUTE + 10_000) {
  const parsed = parseConfig(text, { venues: ['DEMOEX'] })
  if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
  const time = manualClock(at)
  const exchange = createFakeExchange({ now: time.clock.now })
  const served = customAdapter(parsed.config, { fetch: exchange.fetch, now: time.clock.now }).open(time.clock)
  return { time, served, feed: served.feed! }
}

/** 一根收完的 1 分钟线是 barAt(index, 59)：开 100 + index % 5，高 开+1.59，低 开-1，收 开+0.59，量 60。5 根对齐的 5 分钟桶因此都是同一个样子。 */
const CLOSED_M5 = { open: 100, high: 105.59, low: 99, close: 104.59, volume: 300 }
const expectBar = (bar: Bar, expected: Record<string, number>) => {
  for (const [key, value] of Object.entries(expected)) expect(bar[key as keyof Bar] as number).toBeCloseTo(value, 6)
}

describe('只声明了 1 分钟的用户源：5 分钟从 1 分钟合成', () => {
  it('金样例：收完的 5 分钟线 = 第一根开、最大高、最小低、最后一根收、量求和；桶从 UTC 整 5 分起', async () => {
    const { feed } = open()
    // end 落在 09:55 桶里：这个桶是整桶，往前再一根 09:50。
    const bars = await feed.getBars({
      symbol: ID,
      interval: 'M5',
      limit: 2,
      end: FIRST_BAR + 57 * MINUTE,
      signal,
    })
    expect(bars.map((bar) => bar.time)).toEqual([FIRST_BAR + 50 * MINUTE, FIRST_BAR + 55 * MINUTE])
    for (const bar of bars) expectBar(bar, CLOSED_M5)
  })

  it('没声明 5 分钟，但 1 分钟还是原生透传：不合成', async () => {
    const { feed } = open()
    const bars = await feed.getBars({ symbol: ID, interval: 'M1', limit: 3, end: FIRST_BAR + 10 * MINUTE, signal })
    expect(bars.map((bar) => bar.time)).toEqual([8, 9, 10].map((i) => FIRST_BAR + i * MINUTE))
  })

  it('实时：走动中的那一根随 1 分钟线的更新实时变，同一个 time；换分钟后这一根接着合进新分钟', async () => {
    const { time, feed } = open()
    const bars: Bar[] = []
    const stop = feed.subscribeBars({ symbol: ID, interval: 'M5' }, (bar) => bars.push(bar))
    // 现在是 12:00:10：12:00 这根 1 分钟线走了 10 秒（量 11），它在 12:00 的 5 分钟桶里
    await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0))
    const bucket = FIRST_BAR + 180 * MINUTE
    expect(bars.at(-1)!.time).toBe(bucket)
    expect(bars.at(-1)!.volume).toBeCloseTo(11, 6)

    time.advance(5_000)
    await vi.waitFor(() => expect(bars.at(-1)!.volume).toBeCloseTo(16, 6))
    expect(bars.every((bar) => bar.time === bucket)).toBe(true)

    // 过了这一分钟（12:01:10）：12:00 那根收完（量 60）、12:01 那根走了 10 秒（量 11），同一个桶里合起来 71
    time.advance(55_000)
    await vi.waitFor(() => expect(bars.at(-1)!.volume).toBeCloseTo(71, 6))
    expect(bars.at(-1)!.time).toBe(bucket)
    expectBar(bars.at(-1)!, { open: 100 + (180 % 5) })
    stop()
  })
})

describe('单页的源', () => {
  it('每次向 1 分钟取的根数比单页上限少两根，合成不会撞上「单页满了报 truncated」', async () => {
    const text = DEMO_YAML.replace('paginator: { type: time, page_size: 3 }', 'single_page: { max_records: 40 }')
    const { feed } = open(text)
    // 20 根 5 分钟 = 100 根 1 分钟，要分好几页取（每页 38 根）；一页 1000 根的话会撞上 40 的上限
    const bars = await feed.getBars({ symbol: ID, interval: 'M5', limit: 20, end: FIRST_BAR + 120 * MINUTE, signal })
    expect(bars).toHaveLength(20)
    expect(bars.map((bar) => bar.time)).toEqual(Array.from({ length: 20 }, (_, i) => FIRST_BAR + (25 + i * 5) * MINUTE))
    for (const bar of bars) expectBar(bar, CLOSED_M5)
  })
})

describe('单页的源：原生周期也不撞单页上限', () => {
  const single = DEMO_YAML.replace('paginator: { type: time, page_size: 3 }', 'single_page: { max_records: 40 }')

  it('图表一次要的根数不少于单页上限（往左翻历史一页 1000 根）：窗口切成几段各取一次再接起来，不报 truncated，也不少根', async () => {
    const { feed } = open(single)
    const bars = await feed.getBars({ symbol: ID, interval: 'M1', limit: 100, end: FIRST_BAR + 120 * MINUTE, signal })
    expect(bars.map((bar) => bar.time)).toEqual(Array.from({ length: 100 }, (_, i) => FIRST_BAR + (21 + i) * MINUTE))
  })

  it('实时合成的补桶要桶里已收完的底柱（12:45 时 1 小时桶里已有 45 根，比单页上限 40 多）：照样补得上，量 = 45 根整分钟线 + 走动中的这根', async () => {
    const { feed } = open(single, FIRST_BAR + 225 * MINUTE + 10_000)
    const bars: Bar[] = []
    const statuses: boolean[] = []
    const stop = feed.subscribeBars(
      { symbol: ID, interval: 'H1' },
      (bar) => bars.push(bar),
      (live) => statuses.push(live),
    )
    await vi.waitFor(() => expect(bars.length).toBeGreaterThan(0))
    expect(statuses).not.toContain(false)
    expect(bars.at(-1)!.time).toBe(FIRST_BAR + 180 * MINUTE)
    expect(bars.at(-1)!.volume).toBeCloseTo(45 * 60 + 11, 6)
    stop()
  })
})

describe('合不出来的周期', () => {
  it('只有 1 分钟时日线合不出来（日以上不从日内合）：中文报错，说清源有哪些周期', async () => {
    const { feed } = open()
    const error = await feed.getBars({ symbol: ID, interval: 'D', limit: 3, signal }).then(
      () => null,
      (reason: unknown) => reason as Error,
    )
    expect(error?.message).toBe('这个数据源没有 1 日 周期，也合不出来；它有的周期：1m')
    expect(error?.message).not.toMatch(/no D bars/)
  })

  it('订阅也一样：不订阅，状态报未连接，原因是带描述符的消息（界面按语言翻）', () => {
    const { feed } = open()
    const statuses: Array<{ live: boolean; message?: Text }> = []
    feed.subscribeBars(
      { symbol: ID, interval: 'D' },
      () => {},
      (live, message) => statuses.push({ live, message }),
    )
    expect(statuses).toHaveLength(1)
    expect(statuses[0]!.live).toBe(false)
    expect(statuses[0]!.message).toMatchObject({ id: 'market.resample.unsupported' })
    expect(textOf(statuses[0]!.message!)).toContain('1m')
  })
})

describe('限速快照登记的是在用的请求口（#3003 评审）', () => {
  it('同一个连接再打开一次（「重新检测」会这样）：先打开、在用的那一份取数，快照里记得到', async () => {
    const parsed = parseConfig(DEMO_YAML, { venues: ['DEMOEX'] })
    if (!parsed.ok) throw new Error(JSON.stringify(parsed.problems))
    const time = manualClock(FIRST_BAR + 180 * MINUTE + 10_000)
    const exchange = createFakeExchange({ now: time.clock.now })
    const adapter = customAdapter(parsed.config, { fetch: exchange.fetch, now: time.clock.now })
    const live = adapter.open(time.clock)
    adapter.open(time.clock)
    await live.feed!.getBars({ symbol: ID, interval: 'M5', limit: 2, end: FIRST_BAR + 57 * MINUTE, signal })
    const sent = adapter
      .limiters()
      .filter((item) => item.datasets.includes('ohlcv-1m'))
      .map((item) => item.meter.rate().minute.sent)
    expect(sent).toHaveLength(1)
    expect(sent[0]).toBeGreaterThan(0)
  })
})
