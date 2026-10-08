import { PRICE_VOLUME, tradeBars, type Datafeed, type Trade, type TradeBarRule } from '@katanaview/chart'
import { describe, expect, it } from 'vitest'
import { DAY, MAX_BARS_PER_DAY, openTradeSeries, type SeriesEvent } from './trade-series'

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
      return () => { unsubscribed = true }
    },
  }
  return { feed, calls, push: (batch: Trade[]) => push!(batch), unsubscribed: () => unsubscribed }
}

/** 每隔 step 毫秒一笔，从 from 到 to（含），价格来回走。 */
function tape(from: number, to: number, step: number, prefix = 't'): Trade[] {
  const out: Trade[] = []
  for (let time = from, i = 0; time <= to; time += step, i++) out.push({ id: `${prefix}${time}`, time, price: 100 + ((i * 7) % 23) * 0.5, amount: 1 + (i % 3), side: i % 3 === 0 ? 'sell' : 'buy' })
  return out
}

const RULE: TradeBarRule = { type: 'tick', trades: 50 }

/** 跑到 done 或 error 为止，收下所有事件。 */
async function run(feed: Datafeed, days: number, rule = RULE, during?: () => void) {
  const events: SeriesEvent[] = []
  let clock = 0
  let paused = 0
  const finished = new Promise<void>((resolve) => {
    openTradeSeries(feed, { symbol: 'X', rule, tickSize: 0.5, days }, (event) => {
      events.push(event)
      if (event.type === 'done' || event.type === 'error') resolve()
    }, {
      now: () => NOW,
      clock: () => (clock += 30),
      pause: async () => { if (paused++ === 0) during?.() },
    })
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
    expect(older.map((event) => event.bars)).toEqual([build(TODAY - DAY, TODAY - 1), build(TODAY - 2 * DAY, TODAY - DAY - 1)])
    expect(events.at(-1)).toEqual({ type: 'done' })
    expect(events.some((event) => event.type === 'building' && event.day === 0 && event.done > 0 && event.done < 1)).toBe(true)
  })

  it('再往前没有成交就停，不报空的一天', async () => {
    const { feed } = fakeFeed(tape(TODAY, NOW, 5_000))
    const events = await run(feed, 5)
    expect(events.filter((event) => event.type === 'older')).toEqual([])
    expect(events.at(-1)).toEqual({ type: 'done' })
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
    const series = openTradeSeries(feed, { symbol: 'X', rule: RULE, tickSize: 0.5, days: 1 }, (event) => {
      live.push(event)
      if (event.type === 'update') current = [...current.slice(0, event.from), ...event.bars]
    }, { now: () => NOW, clock: () => 0, pause: async () => {} })
    await new Promise((resolve) => setTimeout(resolve, 0))
    current = (live.find((event) => event.type === 'bars') as { bars: typeof bars }).bars
    push(fresh.slice(0, 40))
    push(fresh.slice(40))
    expected.push(fresh.slice(40))
    expect(current).toEqual(expected.bars)
    series()
  })

  it('一个时间窗撞上取数上限就减半重取，不漏成交', async () => {
    const dense = tape(TODAY, TODAY + 59_999, 1).concat(tape(TODAY, TODAY + 9_999, 1, 'u'))
    dense.sort((a, b) => a.time - b.time)
    const { feed, calls } = fakeFeed(dense)
    const events = await run(feed, 1, { type: 'tick', trades: 1000 })
    const bars = events.find((event) => event.type === 'bars')!.bars
    const trades = (rows: Float64Array) => { let count = 0; for (let at = PRICE_VOLUME.trades; at < rows.length; at += PRICE_VOLUME.stride) count += rows[at]; return count }
    expect(bars.reduce((sum, bar) => sum + trades(bar.priceVolumes!), 0)).toBe(dense.length)
    expect(calls.some((call) => call.end - call.start + 1 < 60_000 && call.start === TODAY)).toBe(true)
  })

  it('柱太密就停下来说清楚', async () => {
    const { feed } = fakeFeed(tape(TODAY, NOW, 200))
    const events = await run(feed, 1, { type: 'tick', trades: 1 })
    expect(events.at(-1)).toMatchObject({ type: 'error' })
    expect((events.at(-1) as { message: string }).message).toContain(MAX_BARS_PER_DAY.toLocaleString('en-US'))
  })

  it('关掉之后不再报，退订实时', async () => {
    const { feed, unsubscribed } = fakeFeed(tape(TODAY, NOW, 1_000))
    const events: SeriesEvent[] = []
    let close = () => {}
    await new Promise<void>((resolve) => {
      close = openTradeSeries(feed, { symbol: 'X', rule: RULE, tickSize: 0.5, days: 2 }, (event) => events.push(event), {
        now: () => NOW,
        clock: (() => { let at = 0; return () => (at += 100) })(),
        pause: async () => { close(); resolve() },
      })
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(unsubscribed()).toBe(true)
    expect(events.some((event) => event.type === 'bars' || event.type === 'done')).toBe(false)
  })

  it('数据源没有逐笔：直接报错', () => {
    const events: SeriesEvent[] = []
    openTradeSeries({ getBars: async () => [], subscribeBars: () => () => {} }, { symbol: 'X', rule: RULE, tickSize: 1, days: 1 }, (event) => events.push(event),
      { now: () => NOW, clock: () => 0, pause: async () => {} })
    expect(events).toMatchObject([{ type: 'error' }])
  })
})
