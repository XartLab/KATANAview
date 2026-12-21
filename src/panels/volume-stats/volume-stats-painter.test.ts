// SPDX-License-Identifier: AGPL-3.0-only
import type { Bar, BarsRequest, Datafeed } from '@katanaview/chart'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import { BUCKET_MS, WINDOW } from '../kit/paint/bar-flow'
import type { PainterEnv } from '../kit/paint/paint-protocol'
import type { StatsChartPalette } from '../kit/table/stats-chart'
import { RETRY_MS, createVolumeStatsPainter, type VolumeStatsStatus } from './volume-stats-painter'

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

type Pending = { request: BarsRequest; resolve: (bars: Bar[]) => void; reject: (error: Error) => void }

function fakeFeed() {
  let onBar: ((bar: Bar) => void) | null = null
  let stopped = 0
  const requests: Pending[] = []
  const subscriptions: unknown[] = []
  const feed = {
    getBars: (request: BarsRequest) =>
      new Promise<Bar[]>((resolve, reject) => {
        requests.push({ request, resolve, reject })
      }),
    subscribeBars: (request: unknown, listener: (bar: Bar) => void) => {
      subscriptions.push(request)
      onBar = listener
      return () => {
        stopped += 1
      }
    },
  } as unknown as Datafeed
  return { feed, requests, subscriptions, bar: (bar: Bar) => onBar!(bar), stopped: () => stopped }
}

const palette: StatsChartPalette = { up: '#0f0', down: '#f00', neutral: '#fff', guide: '#888', background: '#000' }
const NOW = Date.UTC(2026, 9, 8, 3, 10)
const LAST = Date.UTC(2026, 9, 8, 3)
const bar = (time: number, volume: number, buyVolume?: number): Bar => ({
  time,
  open: 100,
  high: 110,
  low: 90,
  close: 100,
  volume,
  buyVolume,
})

function setup() {
  const { canvas, strokes } = fakeCanvas()
  const source = fakeFeed()
  const statuses: VolumeStatsStatus[] = []
  const env: PainterEnv = {
    canvas,
    feed: source.feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => statuses.push(status as VolumeStatsStatus),
    gpu: { draw: () => false, error: () => null },
  }
  const painter = createVolumeStatsPainter(env, { palette }, { width: 470, height: 200, ratio: 1 })
  return { painter, source, statuses, strokes }
}

const flush = async () => {
  for (let i = 0; i < 3; i += 1) await Promise.resolve()
}

describe('成交量统计的画家（Worker 里那一半）', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(NOW)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('先订 30 分钟 K 线、再拉最近 96 根；拉回来之前到的实时 K 线先攒着，回来后并进去', async () => {
    const { source, statuses } = setup()
    expect(source.subscriptions).toEqual([{ symbol: 'X', interval: 'M30' }])
    expect(source.requests.map(({ request }) => [request.interval, request.limit])).toEqual([['M30', 2 * WINDOW]])
    source.bar(bar(LAST, 6, 3))
    expect(statuses).toEqual([])
    source.requests[0].resolve([bar(LAST - BUCKET_MS, 2, 1), bar(LAST, 4, 1)])
    await flush()
    // 攒着的那根（LAST，量 6）换掉了拉回来的同一根。
    expect(statuses.at(-1)).toMatchObject({
      state: 'ready',
      readout: { time: null, total: 800, buy: 400, sell: 400, change: null },
    })
    source.bar(bar(LAST, 8, 4))
    expect(statuses.at(-1)?.readout?.total).toBe(1000)
  })

  it('指针在图上：读数换成那一格的；移开回到 24 小时', async () => {
    const { painter, source, statuses } = setup()
    source.requests[0].resolve([bar(LAST - BUCKET_MS, 2, 1), bar(LAST, 4, 1)])
    await flush()
    painter.input({ type: 'pointer', phase: 'move', x: 469, y: 50 })
    expect(statuses.at(-1)?.readout).toEqual({ time: LAST, total: 400, change: 100, buy: 100, sell: 300 })
    painter.input({ type: 'pointer', phase: 'leave', x: 469, y: 50 })
    expect(statuses.at(-1)?.readout?.time).toBeNull()
  })

  it('没有成交、没有主动买量、拉不到：各回报一种状态', async () => {
    const empty = setup()
    empty.source.requests[0].resolve([])
    await flush()
    expect(empty.statuses.at(-1)?.state).toBe('empty')
    const plain = setup()
    plain.source.requests[0].resolve([bar(LAST, 4)])
    await flush()
    expect(plain.statuses.at(-1)).toMatchObject({ state: 'no-split', readout: null })
    const failed = setup()
    failed.source.requests[0].reject(new Error('断了'))
    await flush()
    expect(failed.statuses.at(-1)).toMatchObject({ state: 'error', message: '断了' })
  })

  it('拉不到：实时 K 线照样攒着、不拿它们凑「24 小时」；过 10 秒再拉，拉到了跟攒着的一起算', async () => {
    const { source, statuses } = setup()
    source.requests[0].reject(new Error('断了'))
    await flush()
    source.bar(bar(LAST, 6, 3))
    expect(statuses.at(-1)).toMatchObject({ state: 'error', readout: null })
    vi.advanceTimersByTime(RETRY_MS)
    expect(source.requests).toHaveLength(2)
    source.requests[1].resolve([bar(LAST - BUCKET_MS, 2, 1)])
    await flush()
    expect(statuses.at(-1)).toMatchObject({ state: 'ready', readout: { total: 800 } })
  })

  it('画两条线；释放时退订、作废没回来的请求', async () => {
    const { painter, source, strokes } = setup()
    source.requests[0].resolve([bar(LAST, 4, 1)])
    await flush()
    painter.draw()
    expect(strokes()).toBe(2)
    painter.dispose()
    expect(source.stopped()).toBe(1)
    expect(source.requests[0].request.signal.aborted).toBe(true)
  })
})
