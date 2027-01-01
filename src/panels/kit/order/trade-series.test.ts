// SPDX-License-Identifier: AGPL-3.0-only
import {
  PRICE_VOLUME,
  tradeBars,
  type Bar,
  type Datafeed,
  type Trade,
  type TradeBarRule,
  type TradeCoverage,
} from '@katanaview/chart'
import { describe, expect, it, vi } from 'vite-plus/test'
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
        wait: async () => {},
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
      { now: () => NOW, clock: () => 0, pause: async () => {}, wait: async () => {} },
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
        { now: () => NOW, clock: () => 0, pause: async () => {}, wait: async () => {} },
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
        wait: async () => {},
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
      { now: () => NOW, clock: () => 0, pause: async () => {}, wait: async () => {} },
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
          wait: async () => {},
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
      { now: () => NOW, clock: () => 0, pause: async () => {}, wait: async () => {} },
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
      { now: () => NOW, clock: () => 0, pause: async () => {}, wait: async () => {} },
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    push(tape(NOW + 1, NOW + MAX_TRADE_BARS + 1, 1, 'live'))
    const last = events[events.length - 1]
    expect(last.type).toBe('bars')
    expect(last.type === 'bars' && last.bars.length).toBe(MAX_TRADE_BARS / 2)
  })
})

describe('数据源自己存着逐笔', () => {
  const RECORDED: TradeBarRule = { type: 'time', ms: 300_000 }
  const M5 = 300_000

  /** 最后那张主动单：同一毫秒、同一方向连着的几笔。 */
  const lastOrder = (trades: readonly Trade[]) => {
    const last = trades.at(-1)
    if (!last) return null
    const from = [...trades].findLastIndex((trade) => trade.time !== last.time || trade.side !== last.side) + 1
    const fills = trades.slice(from)
    return {
      time: last.time,
      buy: last.side === 'buy',
      size: fills.reduce((sum, trade) => sum + trade.amount, 0),
      money: fills.reduce((sum, trade) => sum + trade.price * trade.amount, 0),
      fills: fills.length,
    }
  }

  /** 存着逐笔的假源：reached 之后的连续有；每问一次覆盖就往回补 step。lost 是补不回来的一段。 */
  function recordedFeed(trades: readonly Trade[], reached: number, step: number, lost?: { from: number; to: number }) {
    const fake = fakeFeed(trades)
    const state = { reached, asked: 0 }
    const coverage = (start: number, end: number): TradeCoverage => {
      const gaps = lost && lost.to >= start && lost.from <= end ? [{ ...lost, lost: true }] : []
      if (lost && end >= lost.from && end <= lost.to) return { from: end + 1, rest: 'lost', lost, gaps }
      if (lost && end > lost.to && lost.to > Math.max(start, state.reached))
        return { from: lost.to, rest: 'lost', lost, gaps }
      if (state.reached <= start) return { from: start, rest: 'complete', gaps }
      return { from: Math.min(state.reached, end + 1), rest: 'filling', gaps }
    }
    fake.feed.getTradeCoverage = async ({ start, end }) => {
      state.reached -= step
      return coverage(start, end)
    }
    fake.feed.getTradeBars = async ({ ms, tickSize, start, end = NOW }) => {
      state.asked += 1
      if (state.asked > 1) state.reached -= step
      const found = coverage(start, end)
      const from = found.from <= start ? start : TODAY + Math.ceil((found.from - TODAY) / ms) * ms
      const builder = tradeBars({ type: 'time', ms }, tickSize)
      const inside = trades.filter((trade) => trade.time >= from && trade.time <= end)
      builder.push(inside)
      const time = inside.at(-1)?.time ?? end
      return {
        ...found,
        from,
        bars: [...builder.bars],
        edge: {
          time,
          ids: inside.filter((trade) => trade.time === time).map((trade) => trade.id),
          order: lastOrder(inside),
        },
      }
    }
    return { ...fake, state }
  }

  const whole = (trades: readonly Trade[], rule: TradeBarRule) => {
    const builder = tradeBars(rule, 0.5)
    builder.push(trades)
    return builder.bars
  }

  it('时间柱：先出已有的，补上的一截截接在左边，拼起来跟一次建全的一样；一笔都不拉过来', async () => {
    const trades = tape(NOW - 2 * DAY, NOW, 5_000)
    const { feed, calls } = recordedFeed(trades, NOW - 20 * 60_000, 5 * 3600_000)
    const events = await run(feed, 2, RECORDED)
    const first = events.find((event) => event.type === 'bars')!.bars
    expect(first.length).toBeLessThanOrEqual(5)
    const older = events.filter((event) => event.type === 'older').map((event) => event.bars)
    expect([...older.reverse().flat(), ...first]).toEqual(whole(trades, RECORDED))
    expect(calls).toEqual([])
    const said = events.filter((event) => event.type === 'coverage').map((event) => event.coverage)
    expect(said[0]).toMatchObject({ filling: true, lost: [] })
    expect(said.at(-1)).toMatchObject({ from: NOW - 2 * DAY, filling: false })
    expect(events.at(-1)).toEqual({ type: 'done' })
  })

  it('接着实时往下建：历史最后一毫秒算过的不再算，形成中的那根接着长', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const fresh = tape(NOW, NOW + 12 * 60_000, 5_000).map((trade, i) => (i === 0 ? trades.at(-1)! : trade))
    const { feed, push } = recordedFeed(trades, NOW - DAY, 0)
    const events = await run(feed, 1, RECORDED)
    push(fresh)
    const bars = events.find((event) => event.type === 'bars')!.bars
    const update = events.filter((event) => event.type === 'update').at(-1)!
    expect([...bars.slice(0, update.from), ...update.bars]).toEqual(whole([...trades, ...fresh.slice(1)], RECORDED))
  })

  it('一张主动单一半在存档里、一半是实时推来的：并成一张，不当两张小的', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const rest = [1, 2, 3].map((i) => ({ ...trades.at(-1)!, id: `rest-${i}`, price: 100 + i, amount: 7 }))
    const { feed, push } = recordedFeed(trades, NOW - DAY, 0)
    const events = await run(feed, 1, RECORDED)
    push(rest)
    const bars = events.find((event) => event.type === 'bars')!.bars
    const update = events.filter((event) => event.type === 'update').at(-1)!
    expect([...bars.slice(0, update.from), ...update.bars]).toEqual(whole([...trades, ...rest], RECORDED))
  })

  it('旧版服务汇总的柱不带单笔大小：不用它，从逐笔重建', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed, calls } = recordedFeed(trades, TODAY, 0)
    const bars = feed.getTradeBars!
    feed.getTradeBars = async (request) => {
      const found = (await bars(request))!
      return { ...found, bars: found.bars.map(({ orderSizes: _s, bigOrders: _b, ...bar }) => bar) }
    }
    const events = await run(feed, 1, RECORDED)
    expect(events.find((event) => event.type === 'bars')!.bars).toEqual(whole(trades, RECORDED))
    expect(calls.length).toBeGreaterThan(0)
  })

  it('今天还没有成交、昨天的是旧版服务汇总的：昨天那段也从逐笔重建，不丢', async () => {
    const trades = tape(TODAY - DAY, TODAY - 1, 60_000)
    const { feed } = recordedFeed(trades, NOW - 2 * DAY, 0)
    const bars = feed.getTradeBars!
    feed.getTradeBars = async (request) => {
      const found = (await bars(request))!
      return { ...found, bars: found.bars.map(({ orderSizes: _s, bigOrders: _b, ...bar }) => bar) }
    }
    const events = await run(feed, 2, RECORDED)
    const older = events.filter((event) => event.type === 'older').flatMap((event) => event.bars)
    expect(older).toEqual(whole(trades, RECORDED))
  })

  it('补不回来的一段：说出来，缺了成交的那两根不画，更早的照样接上', async () => {
    const lost = { from: NOW - 62 * 60_000, to: NOW - 48 * 60_000 }
    const trades = tape(TODAY, NOW, 5_000).filter((trade) => trade.time <= lost.from || trade.time >= lost.to)
    const { feed } = recordedFeed(trades, NOW - DAY, 0, lost)
    const events = await run(feed, 1, RECORDED)
    const times = events
      .flatMap((event) => (event.type === 'bars' || event.type === 'older' ? event.bars : []))
      .map((bar) => bar.time)
    expect(times.length).toBeGreaterThan(20)
    for (const time of times) expect(time + M5 <= lost.from || time >= lost.to).toBe(true)
    expect(events.filter((event) => event.type === 'coverage').at(-1)!.coverage.lost).toEqual([lost])
    // 缺口前那一根标着后面断开，只有它。
    const all = events.flatMap((event) => (event.type === 'bars' || event.type === 'older' ? event.bars : []))
    const cut = all.filter((bar) => bar.gapAfter)
    expect(cut.map((bar) => bar.time)).toEqual([Math.max(...times.filter((time) => time < lost.from))])
  })

  it('断线重连：实时马上接着画、断口标出来；存档补上以后整份重建，断口没了', async () => {
    const until = NOW + 30 * 60_000
    const trades = tape(TODAY, until, 5_000)
    const seen = trades.filter((trade) => trade.time <= NOW)
    const hole = { from: NOW, to: NOW + 20 * 60_000 }
    const state = { healed: false, dark: true, now: NOW }
    const fake = fakeFeed(trades)
    let status: (live: boolean) => void = () => {}
    let push: (batch: Trade[]) => void = () => {}
    fake.feed.subscribeTrades = (_request, onTrades, onStatus) => {
      push = onTrades
      status = (live) => onStatus?.(live)
      return () => {}
    }
    fake.feed.getTradeCoverage = async ({ start, end }) =>
      state.healed || end <= NOW
        ? { from: start, rest: 'complete', gaps: [] }
        : state.dark
          ? { from: end + 1, rest: 'filling', gaps: [] }
          : { from: hole.to, rest: 'filling', gaps: [{ ...hole, lost: false }] }
    fake.feed.getTradeBars = async ({ start, end = state.now, ms, tickSize }) => {
      const builder = tradeBars({ type: 'time', ms }, tickSize)
      const inside = (state.healed ? trades : seen).filter((trade) => trade.time >= start && trade.time <= end)
      builder.push(inside)
      const last = inside.at(-1)
      return {
        from: start,
        rest: 'complete',
        gaps: [],
        bars: [...builder.bars],
        edge: { time: last?.time ?? end, ids: last ? [last.id] : [], order: lastOrder(inside) },
      }
    }
    const events: SeriesEvent[] = []
    let wake = () => {}
    const stop = openTradeSeries(
      fake.feed,
      { symbol: 'X', rule: RECORDED, tickSize: 0.5, days: 1, since: null },
      (event) => events.push(event),
      {
        now: () => state.now,
        clock: () => 0,
        pause: async () => {},
        wait: () => new Promise((resolve) => (wake = resolve)),
      },
    )
    await vi.waitFor(() => expect(events.at(-1)).toEqual({ type: 'done' }))
    status(false)
    state.now = until
    status(true)
    push(trades.filter((trade) => trade.time >= hole.to && trade.time < until))
    state.dark = false
    const shown = () => {
      const bars = [...events.filter((event) => event.type === 'bars').at(-1)!.bars]
      const at = events.findLastIndex((event) => event.type === 'bars')
      for (const event of events.slice(at))
        if (event.type === 'update') bars.splice(event.from, Infinity, ...event.bars)
      return bars
    }
    expect(shown().at(-1)!.time).toBe(until - M5)
    await vi.waitFor(() => {
      wake()
      expect(shown().filter((bar) => bar.gapAfter).length).toBe(1)
    })
    const cut = shown().findIndex((bar) => bar.gapAfter)
    expect(shown()[cut].time).toBeLessThanOrEqual(hole.from)
    expect(shown()[cut + 1].time).toBeGreaterThanOrEqual(hole.to)
    expect(events.filter((event) => event.type === 'coverage').at(-1)!.coverage).toMatchObject({ hole, filling: true })
    state.healed = true
    await vi.waitFor(() => {
      wake()
      expect(events.filter((event) => event.type === 'bars').length).toBe(2)
    })
    expect(shown()).toEqual(whole(trades, RECORDED))
    stop()
  })

  it('实时推来的重复、更早的成交不再算一遍', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed, push } = recordedFeed(trades, NOW - DAY, 0)
    const events = await run(feed, 1, RECORDED)
    push(trades.slice(-20))
    expect(events.some((event) => event.type === 'update')).toBe(false)
    expect(events.find((event) => event.type === 'bars')!.bars).toEqual(whole(trades, RECORDED))
  })

  /** 等重建的那一轮也走完（第二份 bars 之后的 done）。 */
  const rebuiltOnce = (events: readonly SeriesEvent[]) =>
    vi.waitFor(() => {
      expect(events.filter((event) => event.type === 'bars').length).toBe(2)
      expect(events.at(-1)!.type).toBe('done')
    })

  /** 中间有一段正在补（刚关过机）：前 polls 次问还缺着，之后补上。 */
  function holedFeed(trades: readonly Trade[], hole: { from: number; to: number }, polls: number) {
    const { feed } = recordedFeed(trades, TODAY - DAY, 0)
    const state = { polls }
    const bars = feed.getTradeBars!
    const found = (start: number, end: number): TradeCoverage => {
      if (state.polls <= 0 || end < hole.from || start >= hole.to) return { from: start, rest: 'complete', gaps: [] }
      const gaps = [{ from: Math.max(start, hole.from), to: Math.min(end, hole.to), lost: false }]
      return { from: end < hole.to ? end + 1 : hole.to + 1, rest: 'filling', gaps }
    }
    feed.getTradeCoverage = async ({ start, end }) => {
      state.polls -= 1
      return found(start, end)
    }
    feed.getTradeBars = async (request) => {
      const { start, end = NOW, ms } = request
      const covered = found(start, end)
      const from = covered.from <= start ? start : TODAY + Math.ceil((covered.from - TODAY) / ms) * ms
      if (from > end) return { ...covered, from, bars: [], edge: { time: end, ids: [], order: null } }
      return { ...(await bars({ ...request, start: from }))!, ...covered, from }
    }
    return feed
  }

  it('中间一段正在补：不等它，更早存着的先画上，说清哪一段还空着；补完整份重建成一次建全的样子', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const hole = { from: NOW - 62 * 60_000, to: NOW - 28 * 60_000 }
    const events = await run(holedFeed(trades, hole, 3), 1, RECORDED)
    await rebuiltOnce(events)
    const rebuilt = events.findLastIndex((event) => event.type === 'bars')
    const before = events.slice(0, rebuilt)
    const early = before.flatMap((event) => (event.type === 'bars' || event.type === 'older' ? event.bars : []))
    expect(early.some((bar) => bar.time === TODAY)).toBe(true)
    for (const bar of early) expect(bar.time + M5 <= hole.from || bar.time >= hole.to).toBe(true)
    expect(before.filter((event) => event.type === 'coverage').at(-1)!.coverage).toMatchObject({ hole, filling: true })
    const last = events[rebuilt]
    expect(last.type === 'bars' && last.bars).toEqual(whole(trades, RECORDED))
    expect(events.filter((event) => event.type === 'coverage').at(-1)!.coverage).toMatchObject({ filling: false })
    expect(events.filter((event) => event.type === 'coverage').at(-1)!.coverage.hole).toBeUndefined()
  })

  it.each([
    ['从前几根缺起', NOW - 62 * 60_000],
    ['只缺现在这一根里的一截（刚断线重连）', NOW],
  ])('现在这一根还没补全：也不等，更早的照画，补全后重建（%s）', async (_name, from) => {
    const trades = tape(TODAY, NOW, 5_000)
    const hole = { from, to: NOW + 1_000 }
    const events = await run(holedFeed(trades, hole, 3), 1, RECORDED)
    await rebuiltOnce(events)
    const bars = events.filter((event) => event.type === 'bars').map((event) => event.bars)
    expect(bars.length).toBe(2)
    expect(bars[0]).toEqual([])
    // 现在这一根都还不全：不说补到了哪一刻。
    expect(events.find((event) => event.type === 'coverage')!.coverage).toMatchObject({ from: null, filling: true })
    const first = events.findIndex((event) => event.type === 'older')
    expect(first).toBeGreaterThan(0)
    expect(first).toBeLessThan(events.findLastIndex((event) => event.type === 'bars'))
    expect(bars[1]).toEqual(whole(trades, RECORDED))
  })

  it('已经出图以后取更早的失败：接着重试，不把图停掉；一直不行就留着已有的、说原因', async () => {
    const trades = tape(TODAY - DAY, NOW, 5_000)
    for (const failures of [3, Infinity]) {
      const { feed } = recordedFeed(trades, NOW - 2 * DAY, 0)
      const bars = feed.getTradeBars!
      let asked = 0
      feed.getTradeBars = async (request) => {
        asked += 1
        if (asked > 1 && asked <= 1 + failures) throw new Error('服务断了')
        return bars(request)
      }
      const events = await run(feed, 2, RECORDED)
      expect(events.some((event) => event.type === 'error')).toBe(false)
      const last = events.at(-1)!
      if (failures === 3) {
        expect(last).toEqual({ type: 'done' })
        expect(events.some((event) => event.type === 'older')).toBe(true)
      } else expect(last).toMatchObject({ type: 'done', message: { id: 'flow.olderFailed' } })
    }
  })

  it('别的柱：先从补到的那一刻建起来，补到 0 点后整份重建，跟一次建全的一样', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed } = recordedFeed(trades, NOW - 30 * 60_000, 3600_000)
    const events = await run(feed, 1)
    const shown = events.filter((event) => event.type === 'bars').map((event) => event.bars)
    expect(shown.length).toBe(2)
    expect(shown[0].length).toBeLessThan(shown[1].length)
    expect(shown[1]).toEqual(whole(trades, RULE))
  })

  it('别的柱：刚重启、新的一笔还没到时不逼数据源去取一整天，等存着的补上再整份重建', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed, state, calls } = recordedFeed(trades, NOW + 1, 0)
    let asked = 0
    const coverage = feed.getTradeCoverage!
    feed.getTradeCoverage = async (request) => {
      if (++asked === 3) state.reached = TODAY
      return coverage(request)
    }
    const events = await run(feed, 1)
    const shown = events.filter((event) => event.type === 'bars').map((event) => event.bars)
    expect(shown[0]).toEqual([])
    expect(shown.at(-1)).toEqual(whole(trades, RULE))
    expect(events.find((event) => event.type === 'coverage')!.coverage).toMatchObject({ from: null, filling: true })
    expect(calls.length).toBeGreaterThan(0)
    expect(asked).toBeGreaterThanOrEqual(3)
  })

  it('这个品种没有在存：照原来的现取现建', async () => {
    const trades = tape(TODAY, NOW, 5_000)
    const { feed, calls } = fakeFeed(trades)
    feed.getTradeBars = async () => null
    feed.getTradeCoverage = async () => null
    const events = await run(feed, 1, RECORDED)
    expect(events.find((event) => event.type === 'bars')!.bars).toEqual(whole(trades, RECORDED))
    expect(calls.length).toBeGreaterThan(0)
    expect(events.some((event) => event.type === 'coverage')).toBe(false)
  })
})

describe('UTC 换日后逐笔存档加载（#3769）', () => {
  const M5 = 300_000
  const MINUTE = 60_000
  const RECORDED: TradeBarRule = { type: 'time', ms: M5 }

  /**
   * 照 trade-archive.ts（coverageOf / timeBars）的真实语义建假源：
   * - 盘上存着多天逐笔，中间可挖掉永久补不回来的缺口（lost，按查询区间截断进 gaps，但 found.lost 保留原边界）；
   * - 可额外模拟「当前正在补」的缺口（fillingHole，前 polls 次查询还缺着，之后补齐）。
   */
  function archiveFeed(options: {
    now: number
    serverNow?: number
    trades: readonly Trade[]
    lostGaps?: readonly { from: number; to: number }[]
    fillingHole?: { from: number; to: number; polls: number }
  }) {
    const serverNow = options.serverNow ?? options.now
    const lostGaps = [...(options.lostGaps ?? [])].sort((a, b) => a.from - b.from)
    let fillingPolls = options.fillingHole?.polls ?? 0
    const coverageChecks: { start: number; end: number }[] = []

    const activeGaps = () => {
      const list: { from: number; to: number; lost: boolean }[] = lostGaps.map((g) => ({ ...g, lost: true }))
      if (options.fillingHole && fillingPolls > 0)
        list.push({ from: options.fillingHole.from, to: options.fillingHole.to, lost: false })
      return list.sort((a, b) => a.from - b.from)
    }

    const coverage = (start: number, end: number): TradeCoverage => {
      const all = activeGaps()
      // 照 trade-archive.ts:758-766：gaps 按 [start, end] 截断；found.lost 保留真实边界。
      const gaps = all
        .filter((g) => g.from <= end && g.to >= start)
        .map((g) => ({ from: Math.max(start, g.from), to: Math.min(end, g.to), lost: g.lost }))
      // 从 end 往回找最近的缺口
      const hit = [...all].reverse().find((g) => g.from <= end && g.to >= start)
      if (!hit) return { from: start, rest: 'complete', gaps }
      const from = end <= hit.to ? end + 1 : hit.to + 1
      if (hit.lost) return { from, rest: 'lost', lost: { from: hit.from, to: hit.to }, gaps }
      return { from, rest: 'filling', gaps }
    }

    const fake = fakeFeed(options.trades)
    fake.feed.getTradeCoverage = async ({ start, end }) => {
      coverageChecks.push({ start, end })
      if (fillingPolls > 0) fillingPolls -= 1
      return coverage(start, end)
    }
    fake.feed.getTradeBars = async ({ ms, tickSize, start, end = serverNow }) => {
      const found = coverage(start, end)
      const day = Math.floor(found.from / DAY) * DAY
      const from = found.from <= start ? start : Math.min(day + Math.ceil((found.from - day) / ms) * ms, day + DAY)
      if (from > end) return { ...found, from, bars: [], edge: { time: end, ids: [], order: null } }
      const inside = options.trades.filter((t) => t.time >= from && t.time <= end)
      const builder = tradeBars({ type: 'time', ms }, tickSize)
      builder.push(inside)
      const last = inside.at(-1)
      return {
        ...found,
        from,
        bars: [...builder.bars],
        edge: {
          time: last?.time ?? end,
          ids: last ? inside.filter((t) => t.time === last.time).map((t) => t.id) : [],
          order: null,
        },
      }
    }
    return { feed: fake.feed, coverageChecks }
  }

  /** 用指定假时钟跑到 done（有需要重建的填补缺口时，等到重建一轮的 done）。 */
  async function runAt(feed: Datafeed, now: number, days = 1, waitRebuild = false) {
    const events: SeriesEvent[] = []
    let clock = 0
    let stop = () => {}
    await new Promise<void>((resolve) => {
      let barsCount = 0
      stop = openTradeSeries(
        feed,
        { symbol: 'BTCUSDT-PERP.OKX', rule: RECORDED, tickSize: 0.5, days, since: null },
        (event) => {
          events.push(event)
          if (event.type === 'bars') barsCount += 1
          if (event.type === 'error') resolve()
          if (event.type === 'done' && (!waitRebuild || barsCount >= 2)) resolve()
        },
        {
          now: () => now,
          clock: () => (clock += 30),
          pause: async () => {},
          wait: async () => {},
        },
      )
    })
    stop()
    return events
  }

  const lastBarsIndex = (events: readonly SeriesEvent[]) => {
    for (let i = events.length - 1; i >= 0; i -= 1) if (events[i].type === 'bars') return i
    return -1
  }

  const allBars = (events: readonly SeriesEvent[]) => {
    const lastBars = lastBarsIndex(events)
    const slice = lastBars >= 0 ? events.slice(lastBars) : events
    const head = slice.find((e) => e.type === 'bars')
    const older = slice.filter((e) => e.type === 'older').map((e) => e.bars)
    return [...older.reverse().flat(), ...(head && head.type === 'bars' ? head.bars : [])]
  }

  it.each([
    ['UTC 00:00:30（当天 0 根整柱）', Date.UTC(2027, 0, 1, 0, 0, 30)],
    ['UTC 00:07:00（当天 1 根整柱）', Date.UTC(2027, 0, 1, 0, 7, 0)],
    ['UTC 01:30:00（缺口跨零点）', Date.UTC(2027, 0, 1, 1, 30, 0)],
    ['UTC 23:59:00（日末对照）', Date.UTC(2027, 0, 1, 23, 59, 0)],
  ])('%s：加载 1 天时照样画出存着的柱，并标出 [now-100m, now-70m] 完整缺口', async (_label, now) => {
    const today = Math.floor(now / DAY) * DAY
    const lost = { from: now - 100 * MINUTE, to: now - 70 * MINUTE }
    const trades = tape(today - 2 * DAY, now, 20_000).filter((t) => t.time < lost.from || t.time > lost.to)
    const { feed } = archiveFeed({ now, trades, lostGaps: [lost] })
    const events = await runAt(feed, now, 1)
    const bars = allBars(events)
    expect(bars.length).toBeGreaterThan(200)
    // 零点刚过时（00:00:30、00:07、01:30）必须画出昨天的柱；23:59 时覆盖近 24 小时且不越界到明天。
    if (now - today < 2 * 3_600_000) expect(bars.some((b) => b.time < today)).toBe(true)
    expect(bars.every((b) => b.time <= now)).toBe(true)
    // 缺口两头不画残柱
    for (const bar of bars) expect(bar.time + M5 <= lost.from || bar.time >= lost.to).toBe(true)
    // 缺口完整边界被如实标注（跨零点时不截断到 00:00）
    const cov = events.filter((e) => e.type === 'coverage').at(-1)!.coverage
    expect(cov.lost).toEqual([lost])
  })

  it.each([
    ['UTC 00:00:30', Date.UTC(2027, 0, 1, 0, 0, 30)],
    ['UTC 00:07:00', Date.UTC(2027, 0, 1, 0, 7, 0)],
  ])('%s：当前这一根正在补时，不等它，先画昨天的柱并标注历史缺口，补齐后重建', async (_label, now) => {
    const today = Math.floor(now / DAY) * DAY
    const lost = { from: now - 100 * MINUTE, to: now - 70 * MINUTE }
    const fillingHole = { from: now - 15_000, to: now, polls: 2 }
    const trades = tape(today - 2 * DAY, now, 20_000).filter((t) => t.time < lost.from || t.time > lost.to)
    const { feed } = archiveFeed({ now, trades, lostGaps: [lost], fillingHole })
    const events = await runAt(feed, now, 1, true)
    const secondBars = lastBarsIndex(events)
    expect(secondBars).toBeGreaterThan(0)
    // 重建之前（第一轮）：昨天存着的柱已经先画出来，并且历史缺口已经标出
    const firstRound = events.slice(0, secondBars)
    const firstOlder = firstRound.filter((e) => e.type === 'older').flatMap((e) => e.bars)
    expect(firstOlder.some((b) => b.time < today)).toBe(true)
    expect(firstRound.filter((e) => e.type === 'coverage').at(-1)!.coverage.lost).toEqual([lost])
    // 补齐重建后：完整柱序列与缺口标注仍在，且 filling 结束
    expect(allBars(events).some((b) => b.time < today)).toBe(true)
    const finalCov = events.filter((e) => e.type === 'coverage').at(-1)!.coverage
    expect(finalCov).toMatchObject({ filling: false, lost: [lost] })
  })

  it.each([
    ['UTC 00:00:30', Date.UTC(2027, 0, 1, 0, 0, 30)],
    ['UTC 00:07:00', Date.UTC(2027, 0, 1, 0, 7, 0)],
  ])('%s：当前这一根补不回来（lost）时，昨天和更早的柱照样画出来，两段缺口都标注', async (_label, now) => {
    const today = Math.floor(now / DAY) * DAY
    const olderLost = { from: now - 100 * MINUTE, to: now - 70 * MINUTE }
    const currentLost = { from: now - 20_000, to: now }
    const trades = tape(today - 2 * DAY, now, 20_000).filter(
      (t) => (t.time < olderLost.from || t.time > olderLost.to) && t.time < currentLost.from,
    )
    const { feed } = archiveFeed({ now, trades, lostGaps: [olderLost, currentLost] })
    const events = await runAt(feed, now, 1)
    const bars = allBars(events)
    expect(bars.some((b) => b.time < today)).toBe(true)
    const cov = events.filter((e) => e.type === 'coverage').at(-1)!.coverage
    expect(cov.lost).toEqual([olderLost, currentLost])
  })

  it('时钟偏差：客户端比服务端晚几秒且当前柱正在补时，不会因 before > head 提前中止', async () => {
    const clientNow = Date.UTC(2027, 0, 1, 0, 4, 59)
    const serverNow = Date.UTC(2027, 0, 1, 0, 5, 2)
    const today = Math.floor(clientNow / DAY) * DAY
    const trades = tape(today - DAY, serverNow, 20_000)
    const { feed } = archiveFeed({
      now: clientNow,
      serverNow,
      trades,
      fillingHole: { from: Date.UTC(2027, 0, 1, 0, 5, 1), to: serverNow, polls: 2 },
    })
    const events = await runAt(feed, clientNow, 2, true)
    const secondBars = lastBarsIndex(events)
    const firstOlder = events
      .slice(0, secondBars)
      .filter((e) => e.type === 'older')
      .flatMap((e) => e.bars)
    expect(firstOlder.some((b) => b.time === today)).toBe(true)
    expect(firstOlder.some((b) => b.time < today)).toBe(true)
  })

  it('正在补的缺口跨 UTC 零点：昨天先画出来、hole 合并成完整区间、healed 从跨日起点检查', async () => {
    const now = Date.UTC(2027, 0, 1, 0, 0, 30)
    const today = Math.floor(now / DAY) * DAY
    const fillingHole = { from: today - 10_000, to: today + 25_000, polls: 2 }
    const trades = tape(today - 2 * DAY, now, 20_000)
    const { feed, coverageChecks } = archiveFeed({ now, trades, fillingHole })
    const events = await runAt(feed, now, 1, true)
    const secondBars = lastBarsIndex(events)
    const firstRound = events.slice(0, secondBars)
    const firstOlder = firstRound.filter((e) => e.type === 'older').flatMap((e) => e.bars)
    expect(firstOlder.some((b) => b.time < today)).toBe(true)
    const firstHole = firstRound.filter((e) => e.type === 'coverage').at(-1)!.coverage.hole
    expect(firstHole).toEqual({ from: fillingHole.from, to: fillingHole.to })
    expect(coverageChecks.some((c) => c.start <= fillingHole.from)).toBe(true)
  })
})
