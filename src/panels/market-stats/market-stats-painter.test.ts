// SPDX-License-Identifier: AGPL-3.0-only
import type {
  Bar,
  BarsRequest,
  Datafeed,
  DepthHistoryRequest,
  DepthSnapshot,
  DepthUpdate,
  Trade,
  TradesRequest,
} from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import type { MarketPalette } from './market-stats-draw'
import { SPARK_MS, SPARK_POINTS, sparkRange } from './market-stats-model'
import { RETRY_MS, TRADES_LIMIT, createMarketStatsPainter, type MarketStatsStatus } from './market-stats-painter'

/** 记下每条线画了几个点的假画布。 */
function fakeCanvas() {
  let lines: number[] = []
  let points = 0
  const noop = () => {}
  const g = {
    fillStyle: '',
    strokeStyle: '',
    shadowColor: '',
    shadowBlur: 0,
    lineWidth: 1,
    lineJoin: 'miter',
    setTransform: noop,
    clearRect() {
      lines = []
    },
    arc: noop,
    fill: noop,
    fillRect: noop,
    beginPath() {
      points = 0
    },
    moveTo() {
      points += 1
    },
    lineTo() {
      points += 1
    },
    stroke() {
      lines.push(points)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, lines: () => lines }
}

type Pending<R, T> = { request: R; resolve: (value: T) => void; reject: (error: Error) => void }
const pending =
  <R, T>(list: Pending<R, T>[]) =>
  (request: R) =>
    new Promise<T>((resolve, reject) => {
      list.push({ request, resolve, reject })
    })

function fakeFeed() {
  let depth: ((update: DepthUpdate) => void) | null = null
  let trades: ((batch: Trade[]) => void) | null = null
  let bar: ((bar: Bar) => void) | null = null
  let stopped = 0
  const tradeRequests: Pending<TradesRequest, Trade[]>[] = []
  const depthRequests: Pending<DepthHistoryRequest, DepthSnapshot[]>[] = []
  const barRequests: Pending<BarsRequest, Bar[]>[] = []
  const stop = () => {
    stopped += 1
  }
  const feed = {
    subscribeDepth: (_request: unknown, listener: (update: DepthUpdate) => void) => {
      depth = listener
      return stop
    },
    subscribeTrades: (_request: unknown, listener: (batch: Trade[]) => void) => {
      trades = listener
      return stop
    },
    subscribeBars: (_request: unknown, listener: (bar: Bar) => void) => {
      bar = listener
      return stop
    },
    getTrades: pending(tradeRequests),
    getDepthHistory: pending(depthRequests),
    getBars: pending(barRequests),
  } as unknown as Datafeed
  return {
    feed,
    tradeRequests,
    depthRequests,
    barRequests,
    stopped: () => stopped,
    depth: (update: DepthUpdate) => depth!(update),
    trades: (batch: Trade[]) => trades!(batch),
    bar: (next: Bar) => bar!(next),
  }
}

const palette: MarketPalette = { up: '#0f0', down: '#f00', guide: '#888', background: '#000' }
const NOW = Date.UTC(2026, 9, 8, 3, 0, 15)
/** 走完了的最后一格是 03:00:00 那一格。 */
const LAST = Date.UTC(2026, 9, 8, 3)
const FIRST = LAST - (SPARK_POINTS - 1) * SPARK_MS
const trade = (id: string, time: number, side: Trade['side'], price = 100): Trade => ({
  id,
  time,
  price,
  amount: 1,
  side,
})
/** 买一 99、卖一 101：买 bid × 99、卖 ask × 101 都在 ±2.5% 里。 */
const book = (time: number, bid: number, ask: number): DepthSnapshot => ({
  time,
  bids: [{ price: 99, amount: bid }],
  asks: [{ price: 101, amount: ask }],
})
const bar = (time: number, volume: number, buyVolume: number): Bar => ({
  time,
  open: 100,
  high: 110,
  low: 90,
  close: 100,
  volume,
  buyVolume,
})

function setup() {
  const { canvas, lines } = fakeCanvas()
  const source = fakeFeed()
  const statuses: MarketStatsStatus[] = []
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => statuses.push(status as MarketStatsStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const painter = createMarketStatsPainter(env, view, { width: 302, height: 400, ratio: 1 })
  source.depth({ time: NOW, snapshot: true, bids: [{ price: 99, amount: 3 }], asks: [{ price: 101, amount: 1 }] })
  return { painter, source, statuses, lines }
}

const view = { palette, group: 1, depth: 50 }
const flush = async () => {
  for (let i = 0; i < 5; i += 1) await Promise.resolve()
}

/** 三样历史都给：03:00:00 那一格两笔（买、卖），03:00:12 一笔买（正在走的那一格）；每个格界买 1 卖 1；一根 K 线。 */
async function resolveAll(source: ReturnType<typeof fakeFeed>) {
  source.tradeRequests[0].resolve([
    trade('a', LAST + 1, 'buy'),
    trade('b', LAST + 2, 'sell', 102),
    trade('c', NOW - 3_000, 'buy', 103),
  ])
  source.depthRequests[0].resolve(
    Array.from({ length: SPARK_POINTS }, (_, i) => book(FIRST + (i + 1) * SPARK_MS, 1, 1)),
  )
  source.barRequests[0].resolve([bar(LAST, 4, 1)])
  await flush()
}

describe('市场统计的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('拉 15 分钟的逐笔、每个 10 秒格界的订单簿、24 小时的 30 分钟 K 线', () => {
    const { source } = setup()
    expect(source.tradeRequests.map(({ request }) => [request.start, request.end, request.limit])).toEqual([
      [FIRST, NOW, TRADES_LIMIT],
    ])
    expect(
      source.depthRequests.map(({ request }) => [
        request.start,
        request.end,
        request.step,
        request.group,
        request.depth,
      ]),
    ).toEqual([[FIRST + SPARK_MS, LAST + SPARK_MS, SPARK_MS, 1, 50]])
    expect(source.barRequests.map(({ request }) => [request.interval, request.limit])).toEqual([['M30', 48]])
  })

  it('拉回来之后：最新价、TPS、现在的订单簿深度、24 小时的成交流；拉回来之前到的逐笔按 id 去重并进来', async () => {
    const { source, statuses } = setup()
    source.trades([trade('c', NOW - 3_000, 'buy', 103), trade('d', NOW - 1_000, 'sell', 104)])
    await resolveAll(source)
    expect(statuses.at(-1)).toMatchObject({
      state: 'ready',
      readout: { time: null, price: 104, tps: 0.2, depth: { bid: 297, ask: 101 }, flow: { buy: 100, sell: 300 } },
    })
  })

  it('指着图：读数换成那一格的（TPS 是那 10 秒的笔数 ÷ 10，成交流是那 10 秒的，深度是格末那一刻的）', async () => {
    const { painter, source, statuses } = setup()
    await resolveAll(source)
    painter.input({ type: 'pointer', phase: 'move', x: 301, y: 10 })
    expect(statuses.at(-1)?.readout).toEqual({
      time: LAST + SPARK_MS,
      price: 103,
      tps: 0.2,
      depth: { bid: 99, ask: 101 },
      flow: { buy: 100, sell: 102 },
    })
    painter.input({ type: 'pointer', phase: 'leave', x: 301, y: 10 })
    expect(statuses.at(-1)?.readout.time).toBeNull()
  })

  it('每到一个 10 秒格界从实时订单簿采一本，不重新拉', async () => {
    const { painter, source, statuses } = setup()
    await resolveAll(source)
    vi.advanceTimersByTime(10_000)
    expect(source.depthRequests).toHaveLength(1)
    // 03:00:20 采的那本（买 3、卖 1）现在是最后一个点。
    painter.input({ type: 'pointer', phase: 'move', x: 301, y: 10 })
    expect(statuses.at(-1)?.readout.depth).toEqual({ bid: 297, ask: 101 })
  })

  it('拉完之后订阅再推一次历史里有的成交：不算第二遍', async () => {
    const { source, statuses } = setup()
    await resolveAll(source)
    source.trades([trade('c', NOW - 3_000, 'buy', 103)])
    vi.advanceTimersByTime(500)
    expect(statuses.at(-1)?.readout).toMatchObject({ price: 103, tps: 0.1 })
  })

  it('有一样拉不到：回报错误、另外两样也作废，读数不回报（成交还攒着，TPS 不是 0）；过 10 秒全部重拉', async () => {
    const { source, statuses } = setup()
    source.trades([trade('x', NOW - 1_000, 'buy')])
    source.depthRequests[0].reject(new Error('断了'))
    await flush()
    expect(statuses.at(-1)).toMatchObject({ state: 'error', message: '断了', readout: { tps: null, price: null } })
    expect(source.tradeRequests[0].request.signal.aborted).toBe(true)
    vi.advanceTimersByTime(2_000)
    expect(statuses.at(-1)?.readout.tps).toBeNull()
    vi.advanceTimersByTime(RETRY_MS)
    expect([source.tradeRequests.length, source.depthRequests.length, source.barRequests.length]).toEqual([2, 2, 2])
  })

  it('拉的时候跨过格界：那一刻从实时订单簿采的留着，不空', async () => {
    const { painter, source, statuses } = setup()
    vi.advanceTimersByTime(10_000)
    await resolveAll(source)
    // 03:00:20 是拉的时候跨过的格界（买 3、卖 1）；现在 03:00:25，它是最后一点（03:00:10 那一格的格末）。
    painter.input({ type: 'pointer', phase: 'move', x: 301, y: 10 })
    expect(statuses.at(-1)?.readout).toMatchObject({ time: LAST + 2 * SPARK_MS, depth: { bid: 297, ask: 101 } })
  })

  it('逐笔拉满了：最早那一笔所在的格与更早的格不画', async () => {
    const { painter, source, lines } = setup()
    const many = Array.from({ length: TRADES_LIMIT }, (_, i) =>
      trade(`t${i}`, LAST - 25_000 + Math.floor(i / 10_000), 'buy'),
    )
    source.tradeRequests[0].resolve(many)
    source.depthRequests[0].resolve([])
    source.barRequests[0].resolve([])
    await flush()
    painter.draw()
    // 最早那一笔在 02:59:35：它所在的 02:59:30 那一格不全，与更早的都不画；剩 02:59:40、02:59:50、03:00:00 三个点。
    expect(lines()[0]).toBe(3)
  })

  it('拉回来之前到的 K 线按开盘时间并进来', async () => {
    const { source, statuses } = setup()
    source.bar(bar(LAST, 6, 3))
    source.bar(bar(LAST, 8, 4))
    await resolveAll(source)
    expect(statuses.at(-1)?.readout.flow).toEqual({ buy: 400, sell: 400 })
  })

  it('K 线没有主动买量：成交流写「—」，不把全部算成卖', async () => {
    const { source, statuses } = setup()
    source.tradeRequests[0].resolve([])
    source.depthRequests[0].resolve([])
    source.barRequests[0].resolve([{ time: LAST, open: 100, high: 110, low: 90, close: 100, volume: 4 }])
    await flush()
    expect(statuses.at(-1)?.readout.flow).toBeNull()
  })

  it('档宽变了（知道价格了）：重新拉', () => {
    const { painter, source } = setup()
    painter.view({ ...view, group: 5 })
    expect(source.depthRequests.map(({ request }) => request.group)).toEqual([1, 5])
    expect(source.depthRequests[0].request.signal.aborted).toBe(true)
  })

  it('画五条线，每条 90 个点（拉回来之前不画点）；释放时退订三样、作废没回来的请求', async () => {
    const { painter, source, lines } = setup()
    painter.draw()
    expect(lines()).toEqual([0, 0, 0, 0, 0])
    await resolveAll(source)
    painter.draw()
    expect(lines()).toEqual([SPARK_POINTS, SPARK_POINTS, SPARK_POINTS, SPARK_POINTS, SPARK_POINTS])
    painter.dispose()
    expect(source.stopped()).toBe(3)
    expect(source.tradeRequests[0].request.signal.aborted).toBe(true)
  })
})

describe('OKX 这类：没有历史订单簿、K 线不带主动买量，但数据源自己存着逐笔（#1786）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** reached：存着的逐笔从哪一刻起有。 */
  function recorded(state: { reached: number; onSum?: () => void }) {
    const { canvas } = fakeCanvas()
    const source = fakeFeed()
    const statuses: MarketStatsStatus[] = []
    const asked: { start: number; end: number }[] = []
    let link: (up: boolean) => void = () => {}
    const all = Array.from({ length: 180 }, (_, i) =>
      trade(String(i), NOW - i * 5_000, i % 2 ? 'buy' : 'sell'),
    ).reverse()
    const feed = {
      ...source.feed,
      getDepthHistory: undefined,
      subscribeTrades: (_request: unknown, _on: unknown, onStatus: (up: boolean) => void) => (
        (link = onStatus),
        () => {}
      ),
      getBars: async () => [{ time: LAST, open: 1, high: 1, low: 1, close: 1, volume: 5 }],
      getTradeCoverage: async ({ start, end }: { start: number; end: number }) => ({
        from: Math.max(start, state.reached),
        rest: state.reached <= start ? 'complete' : 'filling',
        gaps: [],
        end,
      }),
      getTrades: async ({ start, end }: { start: number; end: number }) => {
        asked.push({ start, end })
        return all.filter((item) => item.time >= start && item.time <= end)
      },
      getVolumeAtPrice: async () => {
        state.onSum?.()
        return [{ price: 100, volume: 5, trades: 3, buyVolume: 3, sellVolume: 2 }]
      },
    } as unknown as Datafeed
    const painter = createMarketStatsPainter(
      {
        canvas,
        feed,
        now: () => Date.now(),
        symbol: 'X',
        invalidate: () => {},
        report: (status) => statuses.push(status as MarketStatsStatus),
        gpu: { draw: () => false, error: () => null },
      },
      view,
      { width: 302, height: 400, ratio: 1 },
    )
    source.depth({ time: NOW, snapshot: true, bids: [{ price: 99.9, amount: 3 }], asks: [{ price: 100.1, amount: 1 }] })
    return { painter, statuses, asked, link: (up: boolean) => link(up) }
  }

  it('先出存着的那一段，补上一截再要一截；24 小时没盖满时说补到哪儿，盖满了从按价位的汇总算', async () => {
    const state = { reached: NOW - 5 * 60_000 }
    const { painter, statuses, asked } = recorded(state)
    await vi.advanceTimersByTimeAsync(600)
    expect(statuses.at(-1)).toMatchObject({ state: 'ready', flowSince: state.reached, readout: { flow: null } })
    expect(asked[0].start).toBeGreaterThanOrEqual(state.reached)
    state.reached = NOW - 2 * 86_400_000
    await vi.advanceTimersByTimeAsync(3_000)
    expect(asked[1]).toEqual({ start: sparkRange(NOW + 3_600).first, end: asked[0].start - 1 })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(statuses.at(-1)).toMatchObject({ flowSince: null, readout: { flow: { buy: 300, sell: 200 } } })
    painter.dispose()
  })

  it('断线重连：断着的那段不会推过来，等这一格走完再把 15 分钟重新要一次；一直连着就不多要', async () => {
    const { painter, asked, link } = recorded({ reached: 0 })
    await vi.advanceTimersByTimeAsync(600)
    link(true)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(asked).toHaveLength(1)
    const back = Date.now()
    link(false)
    link(true)
    await vi.advanceTimersByTimeAsync(SPARK_MS + 2_000)
    expect(asked).toHaveLength(2)
    expect(asked[1].end).toBeGreaterThanOrEqual(back - 1)
    expect(asked[1].start).toBe(sparkRange(asked[1].end + 1_001).first)
    painter.dispose()
  })

  it('汇总 24 小时时发现存着的坏了一段：不拿缺的当全的', async () => {
    const state = { reached: 0, onSum: () => void (state.reached = NOW) }
    const { painter, statuses } = recorded(state)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(statuses.at(-1)).toMatchObject({ state: 'ready', readout: { flow: null } })
    state.reached = 0
    state.onSum = () => {}
    await vi.advanceTimersByTimeAsync(120_000)
    expect(statuses.at(-1)).toMatchObject({ readout: { flow: { buy: 300, sell: 200 } } })
    painter.dispose()
  })

  it('刚重启、新的一笔还没到：不逼数据源去取这 15 分钟，先出价格与订单簿，补上了再画', async () => {
    const state = { reached: Infinity }
    const { painter, statuses, asked } = recorded(state)
    await vi.advanceTimersByTimeAsync(600)
    expect(statuses.at(-1)).toMatchObject({ state: 'ready' })
    expect(asked).toEqual([])
    state.reached = NOW - 86_400_000 * 2
    await vi.advanceTimersByTimeAsync(3_000)
    expect(asked[0].start).toBe(sparkRange(NOW + 3_600).first)
    painter.dispose()
  })

  it('订单簿只给到千分之一：如实报够到多远，不写成 2.5%', async () => {
    const { painter, statuses } = recorded({ reached: 0 })
    await vi.advanceTimersByTimeAsync(600)
    expect(statuses.at(-1)!.reach).toBeCloseTo(0.001, 6)
    painter.dispose()
  })
})
