// SPDX-License-Identifier: AGPL-3.0-only
import { PRICE_VOLUME, tradeBars, type Bar, type Datafeed, type Trade, type TradeBarRule } from '@katanaview/chart'
import { describe, expect, it } from 'vite-plus/test'
import { DAY, MAX_BARS_PER_DAY, MAX_TRADE_BARS, openTradeSeries, type SeriesEvent } from './trade-series'

const NOW = Date.UTC(2026, 9, 8, 3)
const TODAY = Math.floor(NOW / DAY) * DAY

/** 照数据源契约的假逐笔源：getTrades 取时间段里最近的 limit 笔（升序），subscribeTrades 由测试手推。 */
function fakeFeed(trades: readonly Trade[]) {
  const calls: { start: number; end: number }[] = []
  let push: ((batch: Trade[]) => void) | null = null
  let unsubscribed = false
  const feed: Datafeed = {
    getBars: async () => [],
    subscribeBars: () => () => {},
    async getTrades({ start = -Infinity, end = Infinity, limit }) {
      calls.push({ start, end })
      const inside = trades.filter((trade) => trade.time >= start && trade.time <= end)
      return inside.slice(Math.max(0, inside.length - limit))
    },
    subscribeTrades(_request, onTrades) {
      push = onTrades
      return () => {
        unsubscribed = true
      }
    },
  }
  return { feed, calls, push: (batch: Trade[]) => push!(batch), unsubscribed: () => unsubscribed }
}

/** 每隔 step 毫秒一笔，从 from 到 to（含），价格来回走。 */
function tape(from: number, to: number, step: number, prefix = 't'): Trade[] {
  const out: Trade[] = []
  for (let time = from, i = 0; time <= to; time += step, i++)
    out.push({
      id: `${prefix}${time}`,
      time,
      price: 100 + ((i * 7) % 23) * 0.5,
      amount: 1 + (i % 3),
      side: i % 3 === 0 ? 'sell' : 'buy',
    })
  return out
}

const RULE: TradeBarRule = { type: 'tick', trades: 50 }

/** 跑到 done 或 error 为止，收下所有事件。 */
async function run(
  feed: Datafeed,
  days: number,
  rule = RULE,
  during?: () => void,
  since: number | null = null,
  inferSide?: boolean,
) {
  const events: SeriesEvent[] = []
  let clock = 0
  let paused = 0
  const finished = new Promise<void>((resolve) => {
    openTradeSeries(
      feed,
      { symbol: 'X', rule, tickSize: 0.5, days, since, inferSide },
      (event) => {
        events.push(event)
        if (event.type === 'done' || event.type === 'error') resolve()
      },
      {
        now: () => NOW,
        clock: () => (clock += 30),
        pause: async () => {
          if (paused++ === 0) during?.()
        },
      },
    )
  })
  await finished
  return events
}

describe('逐笔建柱的数据服务', () => {
  it('先建今天（0 点到现在）出图，再一天一天往前补到加载天数；跟直接建的一样', async () => {
    const trades = tape(TODAY - 2 * DAY, NOW, 5_000)
    const { feed } = fakeFeed(trades)
    const events = await run(feed, 3)
    const bars = events.find((event) => event.type === 'bars')!
    const older = events.filter((event) => event.type === 'older')
    const build = (from: number, to: number) => {
      const builder = tradeBars(RULE, 0.5)
      builder.push(trades.filter((trade) => trade.time >= from && trade.time <= to))
      return builder.bars
    }
    expect(bars.bars).toEqual(build(TODAY, NOW))
    expect(older.map((event) => event.bars)).toEqual([
      build(TODAY - DAY, TODAY - 1),
      build(TODAY - 2 * DAY, TODAY - DAY - 1),
    ])
    expect(events.at(-1)).toEqual({ type: 'done' })
    expect(
      events.some((event) => event.type === 'building' && event.day === 0 && event.done > 0 && event.done < 1),
    ).toBe(true)
  })

  it('补推方向：开着时历史分窗取、实时再接上，跟一次建出来的一样；关着时方向不明的成交不进买卖', async () => {
    const unknown = (trade: Trade): Trade => ({ ...trade, side: 'unknown' })
    const history = tape(TODAY, NOW, 5_000).map(unknown)
    const fresh = tape(NOW + 1, NOW + 100_000, 5_000, 'live').map(unknown)
    const { feed, push } = fakeFeed(history)
    const events = await run(feed, 1, RULE, () => push(fresh), null, true)
    const bars = events.find((event) => event.type === 'bars')!.bars
    const expected = tradeBars(RULE, 0.5, { inferSide: true })
    expected.push([...history, ...fresh])
    expect(bars).toEqual(expected.bars)
    const buy = (list: readonly { buyVolume?: number }[]) => list.reduce((sum, bar) => sum + (bar.buyVolume ?? 0), 0)
    expect(buy(bars)).toBeGreaterThan(0)
    const { feed: off } = fakeFeed(history)
    expect(buy((await run(off, 1)).find((event) => event.type === 'bars')!.bars)).toBe(0)
  })

  it('没有成交的那天（周末、节假日）跳过，接着往前补，不报空的一天', async () => {
    const trades = [...tape(TODAY - 3 * DAY, TODAY - 2 * DAY - 1, 60_000), ...tape(TODAY, NOW, 5_000)]
    const { feed } = fakeFeed(trades)
    const events = await run(feed, 5)
    const older = events.filter((event) => event.type === 'older')
    expect(older).toHaveLength(1)
    expect((older[0] as { bars: { time: number }[] }).bars[0].time).toBe(TODAY - 3 * DAY)
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('更早的一天建不出来：停在那里说原因，今天的柱照常', async () => {
    const trades = [...tape(TODAY - DAY, TODAY - 1, 200, 'y'), ...tape(TODAY, NOW, 60_000)]
    const { feed } = fakeFeed(trades)
    const events = await run(feed, 3, { type: 'tick', trades: 1 })
    expect(events.some((event) => event.type === 'bars')).toBe(true)
    expect(events.some((event) => event.type === 'error')).toBe(false)
    expect(events.at(-1)).toMatchObject({ type: 'done', message: expect.objectContaining({ id: 'flow.olderFailed' }) })
  })

  it('今天还没有历史时，实时推来的昨天的成交不算进今天', async () => {
    const { feed, push } = fakeFeed([])
    const yesterday = { id: 'old', time: TODAY - 5, price: 100, amount: 1, side: 'buy' as const }
    const fresh = { id: 'new', time: NOW + 1, price: 100, amount: 1, side: 'buy' as const }
    const events = await run(feed, 1, RULE, () => push([yesterday, fresh]))
    const bars = events.find((event) => event.type === 'bars')!.bars
    expect(bars.map((bar) => bar.time)).toEqual([NOW + 1])
  })

  it('取历史时到的实时成交排着，接上时不重算历史里已经有的；之后的实时成交按序号报改了哪几根', async () => {
    const history = tape(TODAY, NOW, 5_000)
    const { feed, push } = fakeFeed(history)
    const overlap = history.slice(-3)
    const fresh = tape(NOW + 1, NOW + 400_000, 5_000, 'live')
    const events = await run(feed, 1, RULE, () => push([...overlap, ...fresh.slice(0, 40)]))
    const bars = events.find((event) => event.type === 'bars')!.bars
    const expected = tradeBars(RULE, 0.5)
    expected.push([...history, ...fresh.slice(0, 40)])
    expect(bars).toEqual(expected.bars)

    const live: SeriesEvent[] = []
    let current = bars
    const series = openTradeSeries(
      feed,
      { symbol: 'X', rule: RULE, tickSize: 0.5, days: 1, since: null },
      (event) => {
        live.push(event)
        if (event.type === 'update') current = [...current.slice(0, event.from), ...event.bars]
      },
      { now: () => NOW, clock: () => 0, pause: async () => {} },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    current = (live.find((event) => event.type === 'bars') as { bars: typeof bars }).bars
    push(fresh.slice(0, 40))
    push(fresh.slice(40))
    expected.push(fresh.slice(40))
    expect(current).toEqual(expected.bars)
    series()
  })

  it('新价线暂定的那根又不成立：更新报出变少，接起来跟整份重建一样', async () => {
    const rule = { type: 'lineBreak', lines: 3, ms: 60_000 } as const
    const at = (offset: number, price: number): Trade => ({
      id: String(offset),
      time: NOW + offset,
      price,
      amount: 1,
      side: 'buy',
    })
    // 第二轮：第一根线还是暂定的就退回去，一根都不剩。
    for (const list of [
      [at(1, 100), at(60_000, 102), at(120_000, 103), at(120_001, 101)],
      [at(1, 100), at(60_000, 102), at(60_001, 100)],
    ]) {
      const { feed, push } = fakeFeed([])
      let current: Bar[] = []
      const close = openTradeSeries(
        feed,
        { symbol: 'X', rule, tickSize: 1, days: 1, since: null },
        (event) => {
          if (event.type === 'bars') current = event.bars
          if (event.type === 'update') current = [...current.slice(0, event.from), ...event.bars]
        },
        { now: () => NOW, clock: () => 0, pause: async () => {} },
      )
      await new Promise((resolve) => setTimeout(resolve, 0))
      for (const item of list) push([item])
      const whole = tradeBars(rule, 1)
      whole.push(list)
      expect(current).toEqual(whole.bars)
      close()
    }
  })

  it('一个时间窗撞上取数上限就减半重取，不漏成交', async () => {
    const dense = tape(TODAY, TODAY + 59_999, 1).concat(tape(TODAY, TODAY + 9_999, 1, 'u'))
    dense.sort((a, b) => a.time - b.time)
    const { feed, calls } = fakeFeed(dense)
    const events = await run(feed, 1, { type: 'tick', trades: 1000 })
    const bars = events.find((event) => event.type === 'bars')!.bars
    const trades = (rows: Float64Array) => {
      let count = 0
      for (let at = PRICE_VOLUME.trades; at < rows.length; at += PRICE_VOLUME.stride) count += rows[at]
      return count
    }
    expect(bars.reduce((sum, bar) => sum + trades(bar.priceVolumes!), 0)).toBe(dense.length)
    expect(calls.some((call) => call.end - call.start + 1 < 60_000 && call.start === TODAY)).toBe(true)
  })

  it('成交稀的时候窗越放越宽，请求数远少于一分钟一窗，建出的柱不变（#347）', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed, calls } = fakeFeed(trades)
    const events = await run(feed, 1, { type: 'tick', trades: 7 })
    const direct = tradeBars({ type: 'tick', trades: 7 }, 0.5)
    direct.push(trades)
    const bars = events.find((event) => event.type === 'bars')!.bars
    expect(bars).toEqual(direct.bars)
    // 3 小时，一分钟一窗要 180 个请求。
    expect(calls.length).toBeLessThan(40)
    expect(Math.max(...calls.map((call) => call.end - call.start + 1))).toBeGreaterThan(5 * 60_000)
  })

  it('等上一窗的时候下一窗已经发出去了；上一窗撞上限就撤掉已经发出的下一窗再重取（#347）', async () => {
    const pending: { start: number; end: number; signal: AbortSignal; resolve(trades: Trade[]): void }[] = []
    const feed: Datafeed = {
      getBars: async () => [],
      subscribeBars: () => () => {},
      getTrades: ({ start = 0, end = 0, signal }) =>
        new Promise<Trade[]>((resolve) => pending.push({ start, end, signal, resolve })),
      subscribeTrades: () => () => {},
    }
    const events: SeriesEvent[] = []
    openTradeSeries(
      feed,
      { symbol: 'X', rule: RULE, tickSize: 0.5, days: 1, since: null },
      (event) => events.push(event),
      {
        now: () => NOW,
        clock: () => 0,
        pause: async () => {},
      },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    // 第一窗还没回来，第二窗已经在路上，两窗首尾相接。
    expect(pending).toHaveLength(2)
    expect(pending[1].start).toBe(pending[0].end + 1)
    // 第一窗撞上限：第二窗被撤，第一窗的起点重取、窗减半。
    pending[0].resolve(tape(pending[0].start, pending[0].start + 49_999, 1))
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(pending[1].signal.aborted).toBe(true)
    expect(pending[2].start).toBe(pending[0].start)
    expect(pending[2].end - pending[2].start + 1).toBe((pending[0].end - pending[0].start + 1) / 2)
  })

  it('柱太密就停下来说清楚，退订实时，之后来的成交不再排着', async () => {
    const { feed, push, unsubscribed } = fakeFeed(tape(TODAY, NOW, 200))
    const events = await run(feed, 1, { type: 'tick', trades: 1 })
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      message: expect.objectContaining({
        id: 'flow.tooDenseBars',
        values: { max: MAX_BARS_PER_DAY.toLocaleString('en-US') },
      }),
    })
    expect(unsubscribed()).toBe(true)
    push(tape(NOW + 1, NOW + 10, 1, 'late'))
    expect(events.at(-1)).toMatchObject({ type: 'error' })
  })

  it('订阅时就抛错（例：数据源不认这个品种）：报错，不崩', () => {
    const events: SeriesEvent[] = []
    const feed: Datafeed = {
      getBars: async () => [],
      subscribeBars: () => () => {},
      getTrades: async () => [],
      subscribeTrades: () => {
        throw new Error('不是模拟品种：X')
      },
    }
    openTradeSeries(
      feed,
      { symbol: 'X', rule: RULE, tickSize: 1, days: 1, since: null },
      (event) => events.push(event),
      { now: () => NOW, clock: () => 0, pause: async () => {} },
    )
    expect(events).toEqual([{ type: 'error', message: '不是模拟品种：X' }])
  })

  it('关掉之后不再报，退订实时', async () => {
    const { feed, unsubscribed } = fakeFeed(tape(TODAY, NOW, 1_000))
    const events: SeriesEvent[] = []
    let close = () => {}
    await new Promise<void>((resolve) => {
      close = openTradeSeries(
        feed,
        { symbol: 'X', rule: RULE, tickSize: 0.5, days: 2, since: null },
        (event) => events.push(event),
        {
          now: () => NOW,
          clock: (() => {
            let at = 0
            return () => (at += 100)
          })(),
          pause: async () => {
            close()
            resolve()
          },
        },
      )
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unsubscribed()).toBe(true)
    expect(events.some((event) => event.type === 'bars' || event.type === 'done')).toBe(false)
  })

  it('数据源没有逐笔：直接报错', () => {
    const events: SeriesEvent[] = []
    openTradeSeries(
      { getBars: async () => [], subscribeBars: () => () => {} },
      { symbol: 'X', rule: RULE, tickSize: 1, days: 1, since: null },
      (event) => events.push(event),
      { now: () => NOW, clock: () => 0, pause: async () => {} },
    )
    expect(events).toMatchObject([{ type: 'error' }])
  })
})

describe('Order Flow：一笔一根', () => {
  it('只加载最近多久的逐笔（从现在往前，不早于今天 0 点）', async () => {
    const { feed, calls } = fakeFeed(tape(TODAY, NOW, 1_000))
    const events = await run(feed, 1, { type: 'trades', merge: true }, undefined, 15 * 60_000)
    expect(calls[0].start).toBe(NOW - 15 * 60_000)
    const bars = events.find((event) => event.type === 'bars')!
    expect(bars.type === 'bars' && bars.bars.length).toBe(15 * 60 + 1)
  })

  it('实时一直往下建，到了上限丢掉早的一半，整份重发', async () => {
    const { feed, push } = fakeFeed([])
    const events: SeriesEvent[] = []
    openTradeSeries(
      feed,
      { symbol: 'X', rule: { type: 'trades', merge: false }, tickSize: 0.5, days: 1, since: 60_000 },
      (event) => events.push(event),
      { now: () => NOW, clock: () => 0, pause: async () => {} },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    push(tape(NOW + 1, NOW + MAX_TRADE_BARS + 1, 1, 'live'))
    const last = events[events.length - 1]
    expect(last.type).toBe('bars')
    expect(last.type === 'bars' && last.bars.length).toBe(MAX_TRADE_BARS / 2)
  })
})
