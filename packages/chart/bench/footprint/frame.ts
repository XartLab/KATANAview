// SPDX-License-Identifier: AGPL-3.0-only
import { PriceScale } from '../../src/model/price-scale'
import { TimeScale } from '../../src/model/time-scale'
import {
  DEFAULT_OPTIONS,
  mergeOptions,
  PRICE_VOLUME,
  type Bar,
  type DeepPartial,
  type ChartOptions,
} from '../../src/model/types'
import { FootprintCache } from '../../src/render/footprint'
import type { Frame } from '../../src/render/frame'

// 足迹基准的场景与数据（bench/footprint 与 bench/candles 的 fp-draw 共用）。

export const WIDTH = 1600
export const HEIGHT = 900
export const AXIS = { width: 64, height: 28 }
export const WARMUP = 30
export const FRAMES = 180
export const TICK = 0.1

/** cache：带画完的柱的位图缓存（引擎里就是这样）；zoom：每帧也缩放价格轴（缓存每帧都失效，等于每帧现画）。 */
export type Scenario = {
  name: string
  bars: number
  rows: number
  spacing: number
  text: boolean
  cache: boolean
  zoom?: boolean
}

export const SCENARIOS: Scenario[] = [
  { name: '门槛：500 根 × 20 行，强制写字，平移', bars: 500, rows: 20, spacing: 0, text: true, cache: true },
  { name: '同上，不带缓存（每帧现画）', bars: 500, rows: 20, spacing: 0, text: true, cache: false },
  { name: '同上，带缓存但每帧缩放价格轴', bars: 500, rows: 20, spacing: 0, text: true, cache: true, zoom: true },
  { name: '500 根 × 20 行，只有色块，不带缓存', bars: 500, rows: 20, spacing: 0, text: false, cache: false },
  { name: '常用：间距 80，30 行带字，平移', bars: 600, rows: 30, spacing: 80, text: true, cache: true },
  {
    name: '常用：间距 80，30 行带字，每帧缩放价格轴',
    bars: 600,
    rows: 30,
    spacing: 80,
    text: true,
    cache: true,
    zoom: true,
  },
  { name: '常用：间距 120，40 行带字，平移', bars: 600, rows: 40, spacing: 120, text: true, cache: true },
  { name: '缩小：间距 24，40 行色块，平移', bars: 600, rows: 40, spacing: 24, text: false, cache: true },
]

/** 可复现的随机数（mulberry32）。 */
export function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** count 根柱，每根 rows 个价位，从同一个价位起（看得见的柱都在同一段价格里，一屏正好 rows 行）。 */
export function makeBars(count: number, rows: number): Bar[] {
  const next = random(7)
  const out: Bar[] = []
  for (let index = 0; index < count; index++) {
    const levels = new Float64Array(rows * PRICE_VOLUME.stride)
    let volume = 0
    let buyVolume = 0
    for (let row = 0; row < rows; row++) {
      const buy = Math.round(next() * 400) / 10
      const sell = Math.round(next() * 400) / 10
      levels.set(
        [Number((1000 + row * TICK).toFixed(1)), buy + sell, 1 + Math.floor(next() * 30), buy, sell],
        row * PRICE_VOLUME.stride,
      )
      volume += buy + sell
      buyVolume += buy
    }
    const high = 1000 + (rows - 1) * TICK
    out.push({
      time: index * 60_000,
      open: 1000 + next() * (high - 1000),
      high,
      low: 1000,
      close: 1000 + next() * (high - 1000),
      volume,
      buyVolume,
      priceVolumes: levels,
    })
  }
  return out
}

export function frameFor(scenario: Scenario, dpr: number): Frame {
  const paneWidth = WIDTH - AXIS.width
  const paneHeight = HEIGHT - AXIS.height
  const spacing = scenario.spacing || paneWidth / scenario.bars
  const patch: DeepPartial<ChartOptions> = {
    seriesType: 'footprint',
    volume: { visible: false },
    timeScale: { barSpacing: spacing, minBarSpacing: 0.5, maxBarSpacing: 400, rightOffset: 0 },
    footprint: {
      rows: 1,
      tickSize: TICK,
      textWidth: scenario.text ? (scenario.spacing ? 56 : 0) : 10_000,
      candleWidth: scenario.spacing ? 16 : 0,
    },
  }
  const options = mergeOptions(DEFAULT_OPTIONS, patch)
  const time = new TimeScale(options.timeScale)
  time.setWidth(paneWidth)
  const bars = makeBars(scenario.bars, scenario.rows)
  time.setCount(bars.length)
  const price = new PriceScale(options.priceScale)
  price.setHeight(paneHeight)
  const high = 1000 + (scenario.rows - 1) * TICK
  price.autoFit(1000 - TICK, high + TICK, bars[bars.length - 1].close)
  return {
    bars,
    time,
    price,
    options,
    precision: 1,
    now: Date.now(),
    layout: {
      width: WIDTH,
      height: HEIGHT,
      paneWidth,
      paneHeight,
      axisWidth: AXIS.width,
      axisHeight: AXIS.height,
      leftWidth: 0,
      dpr,
    },
    footprints: scenario.cache ? new FootprintCache() : undefined,
  }
}
