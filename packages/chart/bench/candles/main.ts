// SPDX-License-Identifier: AGPL-3.0-only
import { createChart } from '../../src'
import { HEAT_FRAMES, setupHeatmap } from './heatmap'
import { liveOrderFlow, liveTicks, makeBars, makeOrderFlowBars, STEP, TICK } from './data'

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

/** 每个场景多少帧；热力图每帧是软件 WebGL，一帧几百毫秒，少量几帧就够看趋势（见 heatmap.ts）。 */
let FRAMES = 300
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

/** 图型：candles 是 #1407 的 K 线；footprint、tpo 带价位明细（模拟逐笔，见 data.ts），量的是同样的三个场景。 */
export type Kind = 'candles' | 'footprint' | 'tpo' | 'heatmap'
type Scenario = 'zoom' | 'live' | 'pan'

/** 每种图型看多少根：平移与实时更新看 view 根；缩放从 low 根到 min(总数, high) 根再回来。足迹每根要有格子和数字、TPO 要有字母，所以看得少。 */
const VIEWS: Record<Kind, { view: number; low: number; high: number }> = {
  candles: { view: 200, low: 100, high: ZOOM_CLAMP },
  footprint: { view: 40, low: 20, high: 300 },
  tpo: { view: 100, low: 50, high: ZOOM_CLAMP },
  heatmap: { view: 200, low: 100, high: ZOOM_CLAMP },
}

type Plan = { view: number; step: (i: number) => void; pace?: number }
let session: {
  size: number
  dispose: () => void
  /** 热力图：layer.update 累计耗时（ms）；别的图型没有。 */
  updateMs?: () => number
  show: (visible: number) => void
  plans: Record<Scenario, Plan>
} | null = null

async function setup(size: number, kind: Kind) {
  teardown()
  const stage = document.getElementById('stage')!
  FRAMES = kind === 'heatmap' ? HEAT_FRAMES : 300
  if (kind === 'heatmap') {
    const heat = await setupHeatmap(stage, size)
    const { view, low, high } = VIEWS.heatmap
    const zoomSeq = zoomSequence(low, Math.min(size, high))
    session = {
      size,
      dispose: () => heat.dispose(),
      show: heat.show,
      updateMs: heat.updateMs,
      plans: {
        pan: { view, step: heat.step.pan },
        zoom: { view: low, step: (i) => heat.step.zoom(zoomSeq[i]) },
        live: { view, step: heat.step.live, pace: 16 },
      },
    }
    return
  }
  const orderFlow = kind !== 'candles'
  const bars = orderFlow ? makeOrderFlowBars(size) : makeBars(size)
  const chart = createChart(stage, {
    intervalMs: STEP,
    timeZone: 'utc',
    grid: 'both',
    precision: 2,
    seriesType: kind === 'candles' ? 'candles' : kind,
    footprint: orderFlow ? { tickSize: TICK } : undefined,
    volume: { visible: false },
    maxima: 'off',
    lastPrice: { pulse: false, momentum: false, countdown: false },
    buttons: { navigation: 'hidden', pane: 'hidden' },
  })
  const series = chart.mainSeries()
  series.setData(bars.slice())
  const show = (visible: number) => {
    const to = size + 4.5
    chart.setVisibleLogicalRange({ from: to - visible, to })
  }
  const { view, low, high } = VIEWS[kind]
  const peakVisible = Math.min(size, high)
  const zoomSeq = zoomSequence(low, peakVisible)
  const last = bars[bars.length - 1]
  const ticks = orderFlow ? liveOrderFlow(last, FRAMES) : liveTicks(last, FRAMES)
  session = {
    size,
    dispose: () => chart.remove(),
    show,
    plans: {
      pan: { view, step: () => chart.scrollBars(-3) },
      zoom: { view: low, step: (i) => show(zoomSeq[i]) },
      live: { view, step: (i) => series.update({ ...ticks[i] }), pace: 16 },
    },
  }
}

/** 缩放的视野序列：low 根到 peak 根再回来，共 FRAMES 帧，按对数等比。 */
function zoomSequence(low: number, peak: number) {
  return Array.from({ length: FRAMES }, (_, i) => {
    const t = i < FRAMES / 2 ? i / (FRAMES / 2 - 1) : (FRAMES - 1 - i) / (FRAMES / 2 - 1)
    return Math.round(Math.exp(Math.log(low) + (Math.log(peak) - Math.log(low)) * t))
  })
}

function teardown() {
  if (!session) return
  session.dispose()
  document.getElementById('stage')!.replaceChildren()
  session = null
}

/** 一个场景的一个量法：interval 连续驱动量帧间隔，js 一帧一个动作量 JS 时间。每次先回到场景的起始视野。 */
async function phase(scenario: Scenario, kind: 'interval' | 'js') {
  if (!session) throw new Error('先 setup')
  const plan = session.plans[scenario]
  session.show(plan.view)
  await settle()
  if (kind === 'interval') return { ...(await frameInterval(plan.step)), frames: FRAMES }
  const before = session.updateMs?.() ?? 0
  const stats = await jsTime(plan.step, plan.pace)
  const update = session.updateMs ? (session.updateMs() - before) / FRAMES : undefined
  return { ...stats, frames: FRAMES, update }
}

const bench = {
  setup,
  phase,
  teardown,
  /** 控制台里一把跑完（run.mjs 不走这条，它要在两个量法之间取 CDP 的数）。 */
  async run(options: { sizes?: number[]; scenarios?: Scenario[]; kind?: Kind } = {}) {
    const status = document.getElementById('status')!
    const out: { size: number; rows: Row[] }[] = []
    for (const size of options.sizes ?? [10_000, 100_000, 1_000_000]) {
      status.textContent = `跑 ${size} 根…`
      await setup(size, options.kind ?? 'candles')
      const rows: Row[] = []
      for (const scenario of options.scenarios ?? (['pan', 'zoom', 'live'] as const)) {
        const interval = (await phase(scenario, 'interval')) as Row['interval']
        const js = (await phase(scenario, 'js')) as Stat
        rows.push({ size, scenario, js, interval })
      }
      teardown()
      out.push({ size, rows })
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
