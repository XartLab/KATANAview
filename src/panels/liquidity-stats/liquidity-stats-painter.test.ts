// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthHistoryRequest, DepthSnapshot, DepthUpdate } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import type { StatsChartPalette } from '../kit/table/stats-chart'
import { BUCKET_MS, SAMPLE_MS, WINDOW } from './liquidity-stats-model'
import { RETRY_MS, createLiquidityStatsPainter, type LiquidityStatsStatus } from './liquidity-stats-painter'

function fakeCanvas() {
  let strokes = 0
  const noop = () => {}
  const g = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'miter',
    setTransform: noop,
    clearRect: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    closePath: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    bezierCurveTo: noop,
    arc: noop,
    fill: noop,
    fillRect: noop,
    stroke() {
      strokes += 1
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, strokes: () => strokes }
}

type Pending = {
  request: DepthHistoryRequest
  resolve: (books: DepthSnapshot[]) => void
  reject: (error: Error) => void
}

function fakeFeed() {
  let depth: ((update: DepthUpdate) => void) | null = null
  let stopped = 0
  const requests: Pending[] = []
  const feed = {
    subscribeDepth: (_request: unknown, onDepth: (update: DepthUpdate) => void) => {
      depth = onDepth
      return () => {
        stopped += 1
      }
    },
    getDepthHistory: (request: DepthHistoryRequest) =>
      new Promise<DepthSnapshot[]>((resolve, reject) => {
        requests.push({ request, resolve, reject })
      }),
  } as unknown as Datafeed
  return { feed, requests, depth: (update: DepthUpdate) => depth!(update), stopped: () => stopped }
}

const palette: StatsChartPalette = { up: '#0f0', down: '#f00', neutral: '#fff', guide: '#888', background: '#000' }
const NOW = Date.UTC(2026, 9, 8, 3, 10, 30)
const LAST = Date.UTC(2026, 9, 8, 3)
const FIRST = LAST - WINDOW * BUCKET_MS
/** 买一 99、卖一 101：买 bid × 99、卖 ask × 101 都在 ±2.5% 里。 */
const book = (time: number, bid: number, ask: number): DepthSnapshot => ({
  time,
  bids: [{ price: 99, amount: bid }],
  asks: [{ price: 101, amount: ask }],
})
/** 历史：上一格（02:30–03:00）每分钟买 1、卖 1；这一格（03:00 起）每分钟买 2、卖 1。 */
const history = () => {
  const out: DepthSnapshot[] = []
  for (let time = FIRST; time <= Math.floor(NOW / SAMPLE_MS) * SAMPLE_MS; time += SAMPLE_MS) {
    out.push(
      time >= LAST ? book(time, 2, 1) : time >= LAST - BUCKET_MS ? book(time, 1, 1) : { time, bids: [], asks: [] },
    )
  }
  return out
}

function setup() {
  const { canvas, strokes } = fakeCanvas()
  const source = fakeFeed()
  const statuses: LiquidityStatsStatus[] = []
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => statuses.push(status as LiquidityStatsStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const painter = createLiquidityStatsPainter(
    env,
    { palette, group: 1, depth: 50 },
    { width: 470, height: 200, ratio: 1 },
  )
  source.depth({ time: NOW, snapshot: true, bids: [{ price: 99, amount: 3 }], asks: [{ price: 101, amount: 1 }] })
  return { painter, source, statuses, strokes }
}

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await Promise.resolve()
}

describe('流动性统计的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('要 49 格里每分钟一本的订单簿历史；没指着图时读数是现在的订单簿，跟上一格的平均比', async () => {
    const { source, statuses } = setup()
    expect(source.requests.map(({ request }) => ({ ...request, signal: null }))).toEqual([
      { symbol: 'X', start: FIRST, end: NOW, step: SAMPLE_MS, group: 1, depth: 50, signal: null },
    ])
    source.requests[0].resolve(history())
    await flush()
    // 现在：买 3 × 99、卖 1 × 101 = 398；上一格平均 99 + 101 = 200。
    expect(statuses.at(-1)).toMatchObject({ state: 'ready', readout: { time: null, total: 398, bid: 297, ask: 101 } })
    expect(statuses.at(-1)!.readout!.change).toBeCloseTo(99)
  })

  it('指着图：读数换成那一格的平均，跟前一格比；移开回到现在', async () => {
    const { painter, source, statuses } = setup()
    source.requests[0].resolve(history())
    await flush()
    painter.input({ type: 'pointer', phase: 'move', x: 469, y: 50 })
    expect(statuses.at(-1)?.readout).toMatchObject({ time: LAST, total: 299, bid: 198, ask: 101 })
    expect(statuses.at(-1)!.readout!.change).toBeCloseTo(49.5)
    painter.input({ type: 'pointer', phase: 'leave', x: 469, y: 50 })
    expect(statuses.at(-1)?.readout?.time).toBeNull()
  })

  it('每过一分钟从实时订单簿采一本接上，不重新要', async () => {
    const { painter, source, statuses } = setup()
    source.requests[0].resolve(history())
    await flush()
    vi.advanceTimersByTime(60_000)
    expect(source.requests).toHaveLength(1)
    painter.input({ type: 'pointer', phase: 'move', x: 469, y: 50 })
    // 这一格多了一本（买 3、卖 1）：11 本买 2、1 本买 3，买的平均 (22 + 3) / 12 × 99。
    expect(statuses.at(-1)?.readout?.bid).toBeCloseTo((25 / 12) * 99)
  })

  it('这 24 小时没有订单簿记录、要不到：各回报一种状态，要不到的过 10 秒再要', async () => {
    const empty = setup()
    empty.source.requests[0].resolve(history().map(({ time }) => ({ time, bids: [], asks: [] })))
    await flush()
    expect(empty.statuses.at(-1)).toMatchObject({ state: 'missing' })
    const failed = setup()
    failed.source.requests[0].reject(new Error('断了'))
    await flush()
    expect(failed.statuses.at(-1)).toMatchObject({ state: 'error', message: '断了' })
    vi.advanceTimersByTime(RETRY_MS)
    expect(failed.source.requests).toHaveLength(2)
  })

  it('档宽变了（知道价格了）：作废上一次，按新档宽重新要', () => {
    const { painter, source } = setup()
    painter.view({ palette, group: 5, depth: 60 })
    expect(source.requests.map(({ request }) => [request.group, request.depth])).toEqual([
      [1, 50],
      [5, 60],
    ])
    expect(source.requests[0].request.signal.aborted).toBe(true)
    painter.view({ palette, group: 5, depth: 60 })
    expect(source.requests).toHaveLength(2)
  })

  it('画两条线；释放时退订、作废没回来的请求、不再采样', async () => {
    const { painter, source, strokes } = setup()
    source.requests[0].resolve(history())
    await flush()
    painter.draw()
    expect(strokes()).toBe(2)
    painter.dispose()
    expect(source.stopped()).toBe(1)
    expect(source.requests[0].request.signal.aborted).toBe(true)
  })
})
