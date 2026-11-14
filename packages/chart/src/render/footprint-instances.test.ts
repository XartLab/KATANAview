// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { PriceScale } from '../model/price-scale'
import { TimeScale } from '../model/time-scale'
import {
  DEFAULT_OPTIONS,
  mergeOptions,
  PRICE_VOLUME,
  type Bar,
  type ChartOptions,
  type DeepPartial,
} from '../model/types'
import type { Frame } from './frame'
import { FLOATS, GLYPHS, buildChunk, type BuildConfig } from './footprint-instances'

/** 一根柱：[价位, 主动买, 主动卖]。 */
function bar(time: number, rows: readonly (readonly [number, number, number])[]): Bar {
  const levels = new Float64Array(rows.length * PRICE_VOLUME.stride)
  rows.forEach(([price, buy, sell], index) =>
    levels.set([price, buy + sell, 1, buy, sell], index * PRICE_VOLUME.stride),
  )
  const prices = rows.map(([price]) => price)
  return {
    time,
    open: prices[0],
    high: Math.max(...prices),
    low: Math.min(...prices),
    close: prices[prices.length - 1],
    volume: rows.reduce((sum, [, b, s]) => sum + b + s, 0),
    priceVolumes: levels,
  }
}

const BARS = [
  bar(0, [
    [100, 0, 10],
    [101, 15, 3],
    [102, 2, 0],
  ]),
  bar(60_000, [
    [101, 4, 4],
    [102, 9, 1],
  ]),
]

function frame(spacing: number, patch: DeepPartial<ChartOptions> = {}, bars: Bar[] = BARS): Frame {
  const options = mergeOptions(DEFAULT_OPTIONS, {
    seriesType: 'footprint',
    timeScale: { barSpacing: spacing, maxBarSpacing: 400, rightOffset: 0 },
    ...patch,
    footprint: { rows: 1, tickSize: 1, ...patch.footprint },
  })
  const time = new TimeScale(options.timeScale)
  time.setWidth(400)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(300)
  price.autoFit(99, 103, 102)
  return {
    bars,
    time,
    price,
    options,
    precision: 0,
    now: 0,
    layout: {
      width: 460,
      height: 328,
      paneWidth: 400,
      paneHeight: 300,
      axisWidth: 60,
      axisHeight: 28,
      leftWidth: 0,
      dpr: 1,
    },
  }
}

const CONFIG: BuildConfig = {
  tick: 1,
  group: 1,
  base: 100,
  inverted: false,
  text: true,
  advance: Array.from(GLYPHS, () => 0.6),
}

/** 实例里每一个的字段：[kind, 起点, 参照长, 占比, 方向, r, g, b, a]。 */
const cellsOf = (cells: Float32Array) =>
  Array.from({ length: cells.length / FLOATS }, (_, index) => {
    const at = index * FLOATS
    return Array.from(cells.slice(at + 3, at + 12))
  })

describe('足迹 GPU 实例', () => {
  it('没有价位明细的柱不进 GPU，调用方画成蜡烛', () => {
    const chunk = buildChunk(frame(120), { time: 0, open: 1, high: 2, low: 1, close: 2, volume: 3 }, CONFIG, undefined)
    expect(chunk).toEqual({ cells: new Float32Array(0), glyphs: new Float32Array(0), plain: true })
  })

  it('每个实例是 FLOATS 个 float；Bid × Ask 每个价位左右各一格，数字一格一个字形', () => {
    const f = frame(120)
    const chunk = buildChunk(f, BARS[0], CONFIG, undefined)
    expect(chunk.plain).toBe(false)
    expect(chunk.cells.length % FLOATS).toBe(0)
    expect(chunk.glyphs.length % FLOATS).toBe(0)
    // 每个有量的一边一格，另有 POC 描框、价值区条。
    expect(chunk.cells.length / FLOATS).toBeGreaterThanOrEqual(3)
    expect(chunk.glyphs.length / FLOATS).toBeGreaterThan(0)
  })

  it('行高不够写字时没有数字实例', () => {
    const chunk = buildChunk(frame(120), BARS[0], { ...CONFIG, text: false }, undefined)
    expect(chunk.glyphs.length).toBe(0)
    expect(chunk.cells.length).toBeGreaterThan(0)
  })

  it('热力色按 Delta 分涨跌：卖多偏红、买多偏绿；颜色是 sRGB 编码值（不转线性）', () => {
    const f = frame(120)
    const sellHeavy = bar(0, [[100, 0, 50]])
    const buyHeavy = bar(60_000, [[100, 50, 0]])
    const [sell] = cellsOf(buildChunk(f, sellHeavy, CONFIG, undefined).cells)
    const [buy] = cellsOf(buildChunk(f, buyHeavy, CONFIG, undefined).cells)
    expect(sell[5]).toBeGreaterThan(sell[6])
    expect(buy[6]).toBeGreaterThan(buy[5])
    // 涨色 #5bd36b 的绿通道 211/255，编码值就是 0.827，线性值只有 0.65。
    expect(buy[6]).toBeGreaterThan(0.7)
  })

  it('指标选中的价位格子排在格子之后，同一行同一边同一色只出一次', () => {
    const f = frame(120)
    const plain = buildChunk(f, BARS[0], CONFIG, undefined).cells.length
    const selected = [
      { index: 0, price: 101, side: 'bid' as const, color: 'rgba(255,0,255,0.5)' },
      { index: 0, price: 101, side: 'bid' as const, color: 'rgba(255,0,255,0.5)' },
    ]
    const withCells = buildChunk(f, BARS[0], CONFIG, selected).cells.length
    expect(withCells - plain).toBe(FLOATS)
  })
})
