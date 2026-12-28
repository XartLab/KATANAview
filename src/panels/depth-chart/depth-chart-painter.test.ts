// SPDX-License-Identifier: AGPL-3.0-only
import type { Datafeed, DepthUpdate } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import { REFRESH_MS, createDepthChartPainter, type DepthChartStatus } from './depth-chart-painter'

function fakeCanvas() {
  const calls = { strokes: 0, fills: 0, colors: [] as string[] }
  const noop = () => {}
  const g = {
    fillStyle: '',
    strokeStyle: '',
    globalAlpha: 1,
    lineWidth: 1,
    lineJoin: 'miter',
    font: '',
    textAlign: '',
    textBaseline: '',
    setTransform: noop,
    setLineDash: noop,
    clearRect: noop,
    beginPath: noop,
    closePath: noop,
    moveTo: noop,
    lineTo: noop,
    fillText: noop,
    fillRect: noop,
    fill() {
      calls.fills += 1
    },
    stroke() {
      calls.strokes += 1
      calls.colors.push(g.strokeStyle)
    },
  }
  return { canvas: { getContext: () => g } as unknown as OffscreenCanvas, calls }
}

const palette = { bid: '#00f', ask: '#f80', muted: '#888', grid: '#333', guide: '#fff' }
const view = { palette, font: '11px monospace', decimals: 2, compact: false }

function setup() {
  const { canvas, calls } = fakeCanvas()
  let depth: ((update: DepthUpdate) => void) | null = null
  let live: ((connected: boolean) => void) | null = null
  let subscriptions = 0
  let stopped = 0
  const feed = {
    subscribeDepth: (
      _request: unknown,
      onDepth: (update: DepthUpdate) => void,
      onLive: (connected: boolean) => void,
    ) => {
      depth = onDepth
      live = onLive
      subscriptions += 1
      return () => {
        stopped += 1
      }
    },
  } as unknown as Datafeed
  const statuses: DepthChartStatus[] = []
  let invalidations = 0
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {
      invalidations += 1
    },
    report: (status) => statuses.push(status as DepthChartStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const painter = createDepthChartPainter(env, view, { width: 456, height: 200, ratio: 1 })
  return {
    painter,
    calls,
    statuses,
    invalidations: () => invalidations,
    stopped: () => stopped,
    send: (update: DepthUpdate) => depth!(update),
    disconnect: () => live!(false),
    subscriptions: () => subscriptions,
  }
}

const SNAPSHOT: DepthUpdate = {
  time: 1,
  snapshot: true,
  bids: [
    { price: 99.9, amount: 2 },
    { price: 99.5, amount: 5 },
  ],
  asks: [
    { price: 100.1, amount: 1 },
    { price: 100.5, amount: 6 },
  ],
}

describe('深度曲线的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('第一本盘口到了马上回报：中间价、bp 档位读数；画两条线', () => {
    const { painter, send, statuses, calls } = setup()
    expect(statuses).toEqual([])
    send(SNAPSHOT)
    expect(statuses.at(-1)).toMatchObject({
      state: 'ready',
      hover: null,
      bands: [
        { band: 10, bid: 2, ask: 1 },
        { band: 25, bid: 2, ask: 1 },
      ],
    })
    expect(statuses.at(-1)!.mid).toBeCloseTo(100)
    painter.draw()
    // 买、卖两条阶梯线各描一次（颜色是传进来的买卖色），中间价虚线用淡色。
    expect(calls.colors.filter((color) => color === palette.bid)).toHaveLength(1)
    expect(calls.colors.filter((color) => color === palette.ask)).toHaveLength(1)
    expect(calls.fills).toBeGreaterThan(1)
  })

  it('切精简不重订阅：传每档绝对量，增量撤档后去掉该档，切专业不再传档位', () => {
    const { painter, send, statuses, subscriptions, calls } = setup()
    send(SNAPSHOT)
    painter.view({ ...view, compact: true })
    expect(statuses.at(-1)?.levels).toEqual({
      bids: [
        { price: 99.9, size: 2 },
        { price: 99.5, size: 5 },
      ],
      asks: [
        { price: 100.1, size: 1 },
        { price: 100.5, size: 6 },
      ],
    })
    painter.draw()
    expect(calls.strokes).toBe(0)
    send({
      time: 2,
      snapshot: false,
      bids: [
        { price: 99.9, amount: 0 },
        { price: 99.5, amount: 0.0000025 },
      ],
      asks: [],
    })
    vi.advanceTimersByTime(REFRESH_MS)
    expect(statuses.at(-1)?.levels?.bids).toEqual([{ price: 99.5, size: 0.0000025 }])
    painter.view(view)
    expect(statuses.at(-1)?.levels).toBeUndefined()
    expect(subscriptions()).toBe(1)
    painter.draw()
    expect(calls.strokes).toBeGreaterThan(0)
  })

  it('精简图不保留断线旧档，单边盘口不传给图表', () => {
    const { painter, send, statuses, disconnect } = setup()
    painter.view({ ...view, compact: true })
    send(SNAPSHOT)
    expect(statuses.at(-1)?.levels).toBeDefined()
    disconnect()
    expect(statuses.at(-1)?.state).toBe('offline')
    expect(statuses.at(-1)?.levels).toBeUndefined()
    send({ ...SNAPSHOT, asks: [] })
    expect(statuses.at(-1)?.state).toBe('one-sided')
    expect(statuses.at(-1)?.levels).toBeUndefined()
  })

  it('盘口一直在变：不逐次重算，隔 REFRESH_MS 才跟上', () => {
    const { send, statuses } = setup()
    send(SNAPSHOT)
    const before = statuses.length
    send({ time: 2, snapshot: false, bids: [{ price: 99.9, amount: 4 }], asks: [] })
    send({ time: 3, snapshot: false, bids: [{ price: 99.9, amount: 8 }], asks: [] })
    expect(statuses).toHaveLength(before)
    vi.advanceTimersByTime(REFRESH_MS)
    expect(statuses).toHaveLength(before + 1)
    expect(statuses.at(-1)!.bands![0]).toMatchObject({ bid: 8 })
  })

  it('只有一边有挂单：回报 one-sided，不画曲线', () => {
    const { painter, send, statuses, calls } = setup()
    send({ time: 1, snapshot: true, bids: SNAPSHOT.bids, asks: [] })
    expect(statuses.at(-1)).toMatchObject({ state: 'one-sided', mid: null, bands: null })
    painter.draw()
    expect(calls.strokes).toBe(0)
  })

  it('指着图：回报指针处的读数；移开回到 null', () => {
    const { painter, send, statuses } = setup()
    send(SNAPSHOT)
    // 图宽 456 - 56（量刻度）= 400；窗口 99.5..100.5，x = 100 处是 99.75。
    painter.input({ type: 'pointer', phase: 'move', x: 100, y: 50 })
    expect(statuses.at(-1)!.hover).toMatchObject({ side: 'bid', cum: 2 })
    expect(statuses.at(-1)!.hover!.price).toBeCloseTo(99.75)
    painter.input({ type: 'pointer', phase: 'move', x: 300, y: 50 })
    expect(statuses.at(-1)!.hover).toMatchObject({ side: 'ask', cum: 1 })
    painter.input({ type: 'pointer', phase: 'leave', x: 300, y: 50 })
    expect(statuses.at(-1)!.hover).toBeNull()
    // 量刻度那一栏里不算指着图。
    painter.input({ type: 'pointer', phase: 'move', x: 430, y: 50 })
    expect(statuses.at(-1)!.hover).toBeNull()
  })

  it('释放时退订、不再重算', () => {
    const { painter, send, stopped, statuses } = setup()
    send(SNAPSHOT)
    painter.dispose()
    expect(stopped()).toBe(1)
    send({ time: 2, snapshot: false, bids: [{ price: 99.9, amount: 4 }], asks: [] })
    const before = statuses.length
    vi.advanceTimersByTime(REFRESH_MS * 2)
    expect(statuses).toHaveLength(before)
  })
})
