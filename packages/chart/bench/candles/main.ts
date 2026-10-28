// SPDX-License-Identifier: AGPL-3.0-only
import { createChart } from '../../src'
import { liveTicks, makeBars, STEP } from './data'

// K 线缩放与实时更新基准（KatanaConsole #1407）：数据 1 万 / 10 万 / 100 万根，量缩放与实时更新每帧的成本。
// 场景与量法照 2026-10-28 的 Vela 对比基准（一次性实验，不在仓库里）：画布 1600×900；缩放 100 根 → min(总数, 3000) → 100 根，
// 共 300 帧按对数等比；实时更新是最后一根每 16 ms 改一次收盘价，300 次；平移看 200 根、每帧往历史挪 3 根，当对照（不该随总数据量涨）。
// 两个数：
// - JS 时间 = 动作的同步部分 + 它引出的全部 requestAnimationFrame 回调的执行时间（包住 rAF 量），不含等垂直同步；
// - 帧间隔 = 连续驱动、每帧一个动作，相邻两次 rAF 的 timestamp 差，含提交、合成、光栅化，是用户看到的流畅度。
// 用法：pnpm bench:candles（run.mjs 起服务、开 Chromium、打印表格并写 results/）；结果也挂在 window.candlesBench 上。

const nativeRaf = window.requestAnimationFrame.bind(window)
const nativeCancel = window.cancelAnimationFrame.bind(window)
const pendingFrames = new Set<number>()
let callbackMs = 0
window.requestAnimationFrame = (cb) => {
  const id = nativeRaf((ts) => {
    pendingFrames.delete(id)
    const start = performance.now()
    try {
      cb(ts)
    } finally {
      callbackMs += performance.now() - start
    }
  })
  pendingFrames.add(id)
  return id
}
window.cancelAnimationFrame = (id) => {
  pendingFrames.delete(id)
  nativeCancel(id)
}

const FRAMES = 300
const ZOOM_CLAMP = 3000
const DROP_MS = 1000 / 60
const nextFrame = () => new Promise<number>((resolve) => nativeRaf(resolve))
const macrotask = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function quantile(values: number[], p: number) {
  const sorted = [...values].sort((a, b) => a - b)
  const at = (sorted.length - 1) * p
  const lo = Math.floor(at)
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (at - lo)
}

export type Stat = { p50: number; p95: number; max: number; drops: number }
const stat = (values: number[]): Stat => ({
  p50: quantile(values, 0.5),
  p95: quantile(values, 0.95),
  max: Math.max(...values),
  drops: values.filter((value) => value > DROP_MS).length,
})

/** 做一个动作，等它引出的帧画完；返回这一帧的 JS 时间。 */
async function measure(act: () => void) {
  await nextFrame()
  callbackMs = 0
  const start = performance.now()
  act()
  const syncMs = performance.now() - start
  await macrotask()
  for (let i = 0; i < 8; i++) {
    await nextFrame()
    if (pendingFrames.size === 0) break
  }
  return syncMs + callbackMs
}

async function jsTime(step: (i: number) => void, pace = 0) {
  const costs: number[] = []
  for (let i = 0; i < FRAMES; i++) {
    const began = performance.now()
    costs.push(await measure(() => step(i)))
    const rest = pace - (performance.now() - began)
    if (pace && rest > 1) await sleep(rest)
  }
  return stat(costs)
}

async function frameInterval(step: (i: number) => void) {
  const intervals: number[] = []
  await new Promise<void>((resolve) => {
    let prev: number | undefined
    let i = 0
    const loop = (ts: number) => {
      if (prev !== undefined) intervals.push(ts - prev)
      prev = ts
      if (i >= FRAMES) return resolve()
      step(i++)
      nativeRaf(loop)
    }
    nativeRaf(loop)
  })
  return {
    p50: quantile(intervals, 0.5),
    p95: quantile(intervals, 0.95),
    over20: intervals.filter((x) => x > 20).length,
  }
}

async function settle() {
  await nextFrame()
  await macrotask()
  await nextFrame()
}

export type Row = {
  size: number
  scenario: 'zoom' | 'live' | 'pan'
  js: Stat
  interval: { p50: number; p95: number; over20: number }
}

async function runSize(size: number, scenarios: string[]) {
  const stage = document.getElementById('stage')!
  stage.replaceChildren()
  const bars = makeBars(size)
  const chart = createChart(stage, {
    intervalMs: STEP,
    timeZone: 'utc',
    grid: 'both',
    precision: 2,
    volume: { visible: false },
    maxima: 'off',
    lastPrice: { pulse: false, momentum: false, countdown: false },
    buttons: { navigation: 'hidden', pane: 'hidden' },
  })
  const series = chart.mainSeries()
  const began = performance.now()
  series.setData(bars.slice())
  const show = (visible: number) => {
    const to = size + 4.5
    chart.setVisibleLogicalRange({ from: to - visible, to })
  }
  show(200)
  await settle()
  const firstMs = performance.now() - began
  const rows: Row[] = []
  const pan = () => chart.scrollBars(-3)
  const peakVisible = Math.min(size, ZOOM_CLAMP)
  const zoomSeq = Array.from({ length: FRAMES }, (_, i) => {
    const t = i < FRAMES / 2 ? i / (FRAMES / 2 - 1) : (FRAMES - 1 - i) / (FRAMES / 2 - 1)
    return Math.round(Math.exp(Math.log(100) + (Math.log(peakVisible) - Math.log(100)) * t))
  })
  const ticks = liveTicks(bars[bars.length - 1], FRAMES)
  const plans: Record<string, { view: number; step: (i: number) => void; pace?: number }> = {
    pan: { view: 200, step: pan },
    zoom: { view: 100, step: (i) => show(zoomSeq[i]) },
    live: { view: 200, step: (i) => series.update({ ...ticks[i] }), pace: 16 },
  }
  for (const name of ['pan', 'zoom', 'live'] as const) {
    if (!scenarios.includes(name)) continue
    const plan = plans[name]
    show(plan.view)
    await settle()
    const interval = await frameInterval(plan.step)
    show(plan.view)
    await settle()
    const js = await jsTime(plan.step, plan.pace)
    rows.push({ size, scenario: name, js, interval })
  }
  chart.remove()
  stage.replaceChildren()
  return { size, firstMs, rows }
}

export type Run = { size: number; firstMs: number; rows: Row[] }

const bench = {
  async run(options: { sizes?: number[]; scenarios?: string[] } = {}) {
    const status = document.getElementById('status')!
    const out: Run[] = []
    for (const size of options.sizes ?? [10_000, 100_000, 1_000_000]) {
      status.textContent = `跑 ${size} 根…`
      out.push(await runSize(size, options.scenarios ?? ['pan', 'zoom', 'live']))
    }
    status.textContent = '完成'
    return out
  },
}

declare global {
  interface Window {
    candlesBench: typeof bench
  }
}
window.candlesBench = bench
