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
import type { Frame } from '../../src/render/frame'
import { FootprintCache } from '../../src/render/footprint'
import { drawMain } from '../../src/render/main-layer'

// 足迹画法基准（KatanaConsole #103）：量 Canvas2D 画足迹的主层每帧 CPU 时间。门槛照 KATANAview 的 Footprint 验收：
// 看得见 500 根 × 20 行、带字，p95 ≤ 8ms。500 根挤在一屏里每根只有 3 像素，真用的时候画成蜡烛（不到 candleWidth）；
// 这里强制画格子、写字，量的是最坏的开销。另外量几个真会出现的姿态。数据是随机生成的柱（不是行情），只用来量画法。
// 用法：vite build --config packages/chart/bench/footprint/vite.config.ts，打开 dist/index.html，点「开始」；
// 结果也挂在 window.footprintBench 上（Console 的 Agent 读）。

const WIDTH = 1600
const HEIGHT = 900
const AXIS = { width: 64, height: 28 }
const WARMUP = 30
const FRAMES = 180
const TICK = 0.1

/** cache：带画完的柱的位图缓存（引擎里就是这样）；zoom：每帧也缩放价格轴（缓存每帧都失效，等于每帧现画）。 */
type Scenario = {
  name: string
  bars: number
  rows: number
  spacing: number
  text: boolean
  cache: boolean
  zoom?: boolean
}

const SCENARIOS: Scenario[] = [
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
function random(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), seed | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** count 根柱，每根 rows 个价位，从同一个价位起（看得见的柱都在同一段价格里，一屏正好 rows 行）。 */
function makeBars(count: number, rows: number): Bar[] {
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

function frameFor(scenario: Scenario, dpr: number): Frame {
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

const quantile = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * q))]
// 量的是画图那一下的 CPU 时间，不靠屏幕刷新：页面在后台（看不见）时 requestAnimationFrame 会停，所以帧与帧之间用消息让一下。
const channel = new MessageChannel()
const nextFrame = () =>
  new Promise<void>((resolve) => {
    channel.port1.onmessage = () => resolve()
    channel.port2.postMessage(0)
  })

type Result = { name: string; visible: string; text: boolean; cache: boolean; p50: number; p95: number; max: number }

async function measure(scenario: Scenario, canvas: HTMLCanvasElement): Promise<Result> {
  const dpr = window.devicePixelRatio || 1
  canvas.width = Math.round(WIDTH * dpr)
  canvas.height = Math.round(HEIGHT * dpr)
  canvas.style.width = `${WIDTH}px`
  canvas.style.height = `${HEIGHT}px`
  const ctx = canvas.getContext('2d')!
  const frame = frameFor(scenario, dpr)
  const times: number[] = []
  for (let index = 0; index < WARMUP + FRAMES; index++) {
    await nextFrame()
    frame.time.scrollBars(index % 2 ? 0.5 : -0.5)
    if (scenario.zoom) frame.price.stretch(index % 2 ? 1.01 : 1 / 1.01)
    const start = performance.now()
    drawMain(ctx, frame)
    const spent = performance.now() - start
    if (index >= WARMUP) times.push(spent)
  }
  const { from, to } = frame.time.visibleRange()
  times.sort((a, b) => a - b)
  const round = (value: number) => Math.round(value * 100) / 100
  return {
    name: scenario.name,
    visible: `${to - from + 1} × ${scenario.rows}`,
    text: scenario.text,
    cache: scenario.cache,
    p50: round(quantile(times, 0.5)),
    p95: round(quantile(times, 0.95)),
    max: round(times[times.length - 1]),
  }
}

async function run() {
  const canvas = document.querySelector<HTMLCanvasElement>('#canvas')!
  const status = document.querySelector<HTMLParagraphElement>('#status')!
  const table = document.querySelector<HTMLTableSectionElement>('#results tbody')!
  table.textContent = ''
  const results: Result[] = []
  for (const scenario of SCENARIOS) {
    status.textContent = `在量：${scenario.name}`
    const result = await measure(scenario, canvas)
    results.push(result)
    const row = table.insertRow()
    for (const cell of [
      result.name,
      result.visible,
      result.text ? '是' : '否',
      result.cache ? '是' : '否',
      `${result.p50}ms`,
      `${result.p95}ms`,
      `${result.max}ms`,
    ])
      row.insertCell().textContent = cell
  }
  const report = {
    at: new Date().toISOString(),
    userAgent: navigator.userAgent,
    dpr: window.devicePixelRatio,
    size: [WIDTH, HEIGHT],
    results,
  }
  document.querySelector('#json')!.textContent = JSON.stringify(report, null, 2)
  status.textContent = '量完了。'
  return report
}

document.querySelector('#env')!.textContent = `${navigator.userAgent} · 设备像素比 ${window.devicePixelRatio}`
document.querySelector('#run')!.addEventListener('click', () => {
  void run()
})
Object.assign(window, { footprintBench: run })
