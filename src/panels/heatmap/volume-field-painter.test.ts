// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs'
import type { Bar, BarsRequest, Datafeed, HeatGrid } from '@katanaview/chart'
import type { HeatmapScene } from '@katanaview/chart/gpu'
import { loadVolumeField, type VolumeFieldModule } from '@katanaview/volume-field'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vite-plus/test'
import type { PaintGpu, PainterEnv } from '../kit/paint-protocol'
import { createHeatmapPainter } from './heatmap-painter'
import type { HeatmapStatus, HeatmapView } from './heatmap-view'
import { BAR_UNITS } from './volume-field-data'

// 热力图切到成交量场（#2819）时 Worker 里那一半：取 K 线、逐根算、实时只换最后一列、按根排的时间轴、往前补历史。
// GPU 层换成记录型的假层（同 heatmap-painter.test.ts）；wasm 用仓库里提交的那一份。

const scenes: HeatmapScene[] = []
const texts: string[] = []
vi.mock('@katanaview/chart/gpu', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@katanaview/chart/gpu')>()),
  HeatmapLayer: class {
    setPalette() {}
    update(scene: HeatmapScene) {
      scenes.push(scene)
      return false
    }
    render() {}
    dispose() {}
  },
}))

let module: VolumeFieldModule
beforeAll(async () => {
  module = await loadVolumeField(
    readFileSync(new URL('../../../packages/volume-field/wasm/volume_field.wasm', import.meta.url)),
  )
})

function fakeContext() {
  const noop = () => {}
  return {
    setTransform: noop,
    clearRect: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    rect: noop,
    clip: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    setLineDash: noop,
    fillRect: noop,
    strokeText: noop,
    fillStyle: '',
    fillText: (text: string) => texts.push(text),
    measureText: (text: string) => ({ width: text.length * 6 }),
  }
}

const VIEW: HeatmapView = {
  source: 'volumeField',
  field: { interval: 'M5', wickWeight: 0.5, window: 20, valueArea: 0.7 },
  tick: 0.5,
  step: 1,
  decimals: 1,
  palette: 'atas',
  lowerPercentile: 20,
  upperPercentile: 98,
  heatmap: true,
  bubbles: true,
  bestPrices: true,
  depth: true,
  volume: true,
  volumeMode: 'split',
  volumeByDelta: false,
  lastPrice: true,
  cvd: true,
  bubbleSize: 20,
  clustering: 3,
  bubbleCalc: 'delta',
  bubbleFill: 'pie',
  mode: '2d',
  legend: true,
  names: { last: '最新', bid: '买一', ask: '卖一' },
  fieldNames: { poc: 'POC', valueHigh: 'VAH', valueLow: 'VAL' },
  colors: {
    background: '#000',
    axis: '#000',
    text: '#fff',
    muted: '#888',
    grid: '#222',
    ask: '#f00',
    bid: '#0f0',
    buy: '#0f0',
    sell: '#f00',
    now: '#ff0',
    poc: '#fa0',
    valueArea: '#ddd',
    crosshair: '#ccc',
    labelText: '#000',
  },
  font: '11px monospace',
}

const FIVE_MINUTES = 300_000
/** 2026-12-11 01:00 UTC 起的 5 分钟 K 线，价在 100 附近来回走。 */
const T0 = Date.UTC(2026, 11, 11, 1)
const barAt = (index: number, volume = 100 + (((index % 50) + 50) % 50)): Bar => {
  const open = 100 + Math.sin(index / 5) * 3
  const close = open + Math.cos(index / 3)
  return {
    time: T0 + index * FIVE_MINUTES,
    open,
    close,
    high: Math.max(open, close) + 0.6,
    low: Math.min(open, close) - 0.4,
    volume,
  }
}
const range = (from: number, to: number) => Array.from({ length: to - from }, (_, k) => barAt(from + k))

/** 数据源夹具：K 线从第 -3000 根到第 count-1 根，getBars 照接口取 [start, end] 里最近的 limit 根。 */
function setup(view: HeatmapView = VIEW, count = 200) {
  const all = range(-3000, count)
  const requests: BarsRequest[] = []
  let onBar: (bar: Bar) => void = () => {}
  const feed = {
    getBars: (request: BarsRequest) => {
      requests.push(request)
      const inside = all.filter(
        (bar) => bar.time <= (request.end ?? Infinity) && bar.time >= (request.start ?? -Infinity),
      )
      return Promise.resolve(inside.slice(-request.limit))
    },
    subscribeBars: (_request: unknown, callback: (bar: Bar) => void, onStatus?: (live: boolean) => void) => {
      onBar = callback
      onStatus?.(true)
      return () => {}
    },
  } as unknown as Datafeed
  const statuses: HeatmapStatus[] = []
  const gpu: PaintGpu = { draw: () => true, error: () => null }
  const canvas = { width: 1600, height: 900, getContext: () => fakeContext() } as unknown as OffscreenCanvas
  const env: PainterEnv = {
    canvas,
    feed,
    now: () => Date.now(),
    symbol: 'X',
    invalidate: () => {},
    report: (status) => statuses.push(status as HeatmapStatus),
    gpu,
  }
  const painter = createHeatmapPainter(env, view, { width: 800, height: 450, ratio: 1 }, () => Promise.resolve(module))
  return { painter, feed, statuses, requests, bar: (bar: Bar) => onBar(bar) }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))
const gridOf = (scene: HeatmapScene) => scene.grids[0]
/** 一列在格子里的量（逐档），给定档的范围。 */
const columnAmounts = (grid: HeatGrid, column: number, from = 180, to = 230) =>
  Array.from({ length: to - from }, (_, k) => grid.amount(column, from + k))

describe('热力图的成交量场', () => {
  beforeEach(() => {
    scenes.length = 0
    texts.length = 0
  })

  it('按 K 线周期取一页 K 线，每根一列写进格子；不画挂单才有的东西，叠 POC 与价值区，时间轴标那根的时刻', async () => {
    const { painter, statuses, requests } = setup()
    await flush()
    expect(requests[0]).toMatchObject({ symbol: 'X', interval: 'M5', limit: 1000 })
    expect(statuses.at(-1)).toMatchObject({ ready: true, live: true, history: 'ready' })
    painter.draw()
    const scene = scenes.at(-1)!
    expect(scene.grids).toHaveLength(1)
    const grid = gridOf(scene)
    expect(grid.columnMs).toBe(BAR_UNITS)
    // 最后一根是第 999 列（第一次取到的最早那根是 0）；列里的量加起来是这根的量。
    expect(grid.latest).toBe(999)
    expect(columnAmounts(grid, 999).reduce((a, b) => a + b, 0)).toBeCloseTo(barAt(199).volume, 3)
    // 价格方向按画面里那些根的高低铺开：第一次画时它们的最高、最低都在画面里，铺满约八成半。
    const shown = range(199 - 101, 200)
    const [low, high] = [Math.min(...shown.map((b) => b.low)) / 0.5, Math.max(...shown.map((b) => b.high)) / 0.5]
    expect(scene.bottom).toBeLessThan(low)
    expect(scene.top).toBeGreaterThan(high)
    expect((high - low) / (scene.top - scene.bottom)).toBeCloseTo(0.85, 2)
    expect(scene.extend).toBeNull()
    expect(scene.bubbles).toHaveLength(0)
    // 跟随实时：画面右边是最后一根右边再留一成半。
    expect(scene.right - 1000 * BAR_UNITS).toBeCloseTo(0.15 * (scene.right - scene.left), 6)
    expect(texts).toEqual(expect.arrayContaining(['POC', 'VAH', 'VAL', '最新']))
    expect(texts).not.toEqual(expect.arrayContaining(['买一']))
    expect(texts.some((text) => /CVD/.test(text))).toBe(false)
    // 时间轴：HH:MM（不是带毫秒的时刻）。
    expect(texts.some((text) => /^\d\d:\d\d$/.test(text))).toBe(true)
    expect(texts.some((text) => /\d\d:\d\d:\d\d\.\d{3}/.test(text))).toBe(false)
    expect(statuses.at(-1)!.legend?.heat).not.toBeNull()
  })

  it('实时：同一根在变只换最后一列，不重取历史；新的一根加一列', async () => {
    const { painter, requests, bar } = setup()
    await flush()
    painter.draw()
    const grid = gridOf(scenes.at(-1)!)
    const before = columnAmounts(grid, 998)
    const last = barAt(199)
    bar({ ...last, high: last.high + 2, volume: last.volume * 3 })
    painter.draw()
    expect(gridOf(scenes.at(-1)!)).toBe(grid)
    expect(columnAmounts(grid, 998)).toEqual(before)
    expect(columnAmounts(grid, 999, 180, 240).reduce((a, b) => a + b, 0)).toBeCloseTo(last.volume * 3, 3)
    bar(barAt(200))
    expect(grid.latest).toBe(1000)
    expect(requests).toHaveLength(1)
  })

  it('平移与缩放不改已算的值；看到最早一根左边时往前补一页，已有的列号与值不变', async () => {
    const { painter, requests } = setup()
    await flush()
    painter.draw()
    const grid = gridOf(scenes.at(-1)!)
    const snapshot = [0, 500, 999].map((column) => columnAmounts(grid, column))
    painter.input({ type: 'wheel', deltaY: 300, x: 100, y: 100 })
    painter.input({ type: 'pointer', phase: 'down', x: 400, y: 200 })
    painter.input({ type: 'pointer', phase: 'move', x: 700, y: 200 })
    painter.input({ type: 'pointer', phase: 'up', x: 700, y: 200 })
    painter.draw()
    expect([0, 500, 999].map((column) => columnAmounts(grid, column))).toEqual(snapshot)
    // 拖到最早一根的左边：补一页，end 是现有第一根之前。
    for (let k = 0; k < 12; k += 1) {
      painter.input({ type: 'pointer', phase: 'down', x: 0, y: 200 })
      painter.input({ type: 'pointer', phase: 'move', x: 800, y: 200 })
      painter.input({ type: 'pointer', phase: 'up', x: 800, y: 200 })
    }
    painter.draw()
    expect(requests).toHaveLength(2)
    expect(requests[1].end).toBe(barAt(-800).time - 1)
    await flush()
    painter.draw()
    expect([0, 500, 999].map((column) => columnAmounts(grid, column))).toEqual(snapshot)
    expect(grid.amount(-1, Math.round(barAt(-801).close / 0.5))).toBeGreaterThan(0)
  })

  it('换回挂单：放掉成交量场，建挂单的画家（订盘口）；成交量场的参数变了不重取 K 线', async () => {
    const { painter, feed, requests } = setup()
    await flush()
    painter.view({ ...VIEW, field: { ...VIEW.field, wickWeight: 0, window: 50 } })
    painter.draw()
    expect(requests).toHaveLength(1)
    expect(scenes.at(-1)!.grids[0].latest).toBe(999)
    const subscribeDepth = vi.fn(() => () => {})
    Object.assign(feed, { subscribeDepth })
    painter.view({ ...VIEW, source: 'book' })
    expect(subscribeDepth).toHaveBeenCalledTimes(1)
    painter.dispose()
  })
})
