// SPDX-License-Identifier: AGPL-3.0-only
import { DEFAULT_OPTIONS } from '../../src/model/types'
import { fontSize } from '../../src/render/canvas'
import type { Frame } from '../../src/render/frame'
import { createCanvas2dRenderer } from './canvas2d-arm'
import { frameFor, HEIGHT, TICK, WIDTH, type Scenario } from './frame'
import { createGlRenderer } from './gl-arm'
import { buildAll, buildAtlas, viewOf, writeBar, type BuildConfig } from './instances'
import { createWebGpuRenderer } from './webgpu-arm'

// 足迹 GPU 画法基准（KatanaConsole #1944）：同一份足迹数据（bench/footprint 的门槛场景）、同一组场景（平移 / 缩放 / 实时）、
// 三种画法：canvas2d（现在的，drawMain + 位图缓存）、gl（A：three.js，格子实例化矩形 + 字形图集实例化四边形）、
// webgpu（B'：同样的画法用 WebGPU 原生写，ChartGPU 加一个足迹系列时足迹那部分的成本）。
// 量法与 bench/candles 一致：JS 时间 = 动作同步部分 + 它引出的 rAF 回调；帧间隔 = 相邻两次 rAF 的 timestamp 差；
// GPU 画法另有「完成」= 从动作开始到 GPU 命令执行完（WebGL gl.finish，WebGPU onSubmittedWorkDone）。
// 用法：pnpm bench:footprint-gpu（run.mjs 起服务、开 Chrome、打印表格并写 results/）。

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
type Stat = { p50: number; p95: number; max: number; drops: number }
const stat = (values: number[]): Stat => ({
  p50: quantile(values, 0.5),
  p95: quantile(values, 0.95),
  max: Math.max(...values),
  drops: values.filter((value) => value > DROP_MS).length,
})

export type Arm = 'canvas2d' | 'gl' | 'webgpu'
type Scene = 'pan' | 'zoom' | 'live'
type Setup = { bars: number; rows: number; spacing?: number; text?: boolean; frames?: number }

type Session = {
  frame: Frame
  frames: number
  info: Record<string, unknown>
  draw: () => void
  done?: () => Promise<void>
  step: Record<Scene, (i: number) => void>
  dispose: () => void
  canvas: HTMLCanvasElement
}
let session: Session | null = null

/** 实时：最后一根每帧换一个新对象，带一行买量变了（跟真行情一样，数据真的变；缓存、实例都要重做这一根）。 */
function liveBar(bar: Frame['bars'][number], i: number) {
  const levels = (bar.priceVolumes as Float64Array).slice()
  const row = Math.floor(levels.length / 5 / 2)
  const bump = i % 2 ? 0.1 : -0.1
  levels[row * 5 + 3] = Math.max(0, levels[row * 5 + 3] + bump)
  levels[row * 5 + 1] = levels[row * 5 + 3] + levels[row * 5 + 4]
  return { ...bar, close: bar.close + bump, priceVolumes: levels }
}

async function setup(arm: Arm, options: Setup): Promise<void> {
  teardown()
  const dpr = window.devicePixelRatio || 1
  const host = document.getElementById('stage')!
  const scenario: Scenario = {
    name: 'fp',
    bars: options.bars,
    rows: options.rows,
    spacing: options.spacing ?? 0,
    text: options.text ?? true,
    cache: arm === 'canvas2d',
  }
  const frame = frameFor(scenario, dpr) as Frame & { bars: Frame['bars'][number][] }
  const frames = options.frames ?? 300
  let flip = 0
  const common = { frame, frames }
  const background = DEFAULT_OPTIONS.colors.background
  if (arm === 'canvas2d') {
    const renderer = createCanvas2dRenderer(host, frame)
    session = {
      ...common,
      info: {},
      canvas: renderer.canvas,
      draw: renderer.draw,
      dispose: renderer.dispose,
      step: {
        pan: () => {
          frame.time.scrollBars(flip++ % 2 ? 0.5 : -0.5)
          renderer.draw()
        },
        zoom: () => {
          frame.price.stretch(flip++ % 2 ? 1.01 : 1 / 1.01)
          renderer.draw()
        },
        live: (i) => {
          const last = frame.bars.length - 1
          frame.bars[last] = liveBar(frame.bars[last], i)
          renderer.draw()
        },
      },
    }
    return
  }
  // GPU 两臂：实例数据一次建好（计时），之后平移与缩放只改 uniform。
  const t0 = performance.now()
  const minSize = 8
  const maxSize = fontSize(frame.options.font)
  const family = frame.options.font.replace(/^.*?\d+(?:\.\d+)?px\s*/, '')
  const atlas = buildAtlas(family, dpr, minSize, maxSize)
  const t1 = performance.now()
  const config: BuildConfig = { tick: TICK, group: 1, base: 1000, atlas }
  const built = buildAll(frame, config)
  const t2 = performance.now()
  const info: Record<string, unknown> = {
    atlasMs: t1 - t0,
    buildMs: t2 - t1,
    cells: built.cellCount,
    glyphs: built.glyphCount,
    bytes: built.cells.byteLength + built.glyphs.byteLength,
    atlasPx: `${atlas.canvas.width}x${atlas.canvas.height}`,
  }
  let gpu: ReturnType<typeof createGlRenderer> | Awaited<ReturnType<typeof createWebGpuRenderer>>
  if (arm === 'gl') {
    gpu = createGlRenderer(host, WIDTH, HEIGHT, dpr, built, atlas, background)
    info.renderer = gpu.renderer
  } else {
    const hex = parseInt(background.slice(1), 16)
    gpu = await createWebGpuRenderer(host, WIDTH, HEIGHT, dpr, built, atlas, [
      (hex >> 16) / 255,
      ((hex >> 8) & 255) / 255,
      (hex & 255) / 255,
    ])
    info.adapter = gpu.adapter
  }
  const draw = () => gpu.draw(viewOf(frame, config))
  const live = (i: number) => {
    const last = frame.bars.length - 1
    frame.bars[last] = liveBar(frame.bars[last], i)
    const n = writeBar(frame, config, frame.bars[last], last, built, built.lastCell, built.lastGlyph)
    gpu.upload(built.lastCell, n.cells, built.lastGlyph, n.glyphs, built.lastCell + n.cells, built.lastGlyph + n.glyphs)
    draw()
  }
  session = {
    ...common,
    info,
    canvas: gpu.canvas,
    draw,
    done: gpu.done,
    dispose: () => gpu.dispose(),
    step: {
      pan: () => {
        frame.time.scrollBars(flip++ % 2 ? 0.5 : -0.5)
        draw()
      },
      zoom: () => {
        frame.price.stretch(flip++ % 2 ? 1.01 : 1 / 1.01)
        draw()
      },
      live,
    },
  }
}

function teardown() {
  if (!session) return
  session.dispose()
  document.getElementById('stage')!.replaceChildren()
  session = null
}

async function measure(act: () => void, done?: () => Promise<void>) {
  await nextFrame()
  callbackMs = 0
  const start = performance.now()
  act()
  const syncMs = performance.now() - start
  let gpuMs: number | undefined
  if (done) {
    await done()
    gpuMs = performance.now() - start
  }
  await macrotask()
  for (let i = 0; i < 8; i++) {
    await nextFrame()
    if (pendingFrames.size === 0) break
  }
  return { js: syncMs + callbackMs, gpuMs }
}

async function jsTime(step: (i: number) => void, pace: number, frames: number, done?: () => Promise<void>) {
  const costs: number[] = []
  const finished: number[] = []
  for (let i = 0; i < frames; i++) {
    const began = performance.now()
    const cost = await measure(() => step(i), done)
    costs.push(cost.js)
    if (cost.gpuMs !== undefined) finished.push(cost.gpuMs)
    const rest = pace - (performance.now() - began)
    if (pace && rest > 1) await sleep(rest)
  }
  return { ...stat(costs), done: finished.length ? stat(finished) : undefined }
}

async function frameInterval(step: (i: number) => void, frames: number) {
  const intervals: number[] = []
  await new Promise<void>((resolve) => {
    let prev: number | undefined
    let i = 0
    const loop = (ts: number) => {
      if (prev !== undefined) intervals.push(ts - prev)
      prev = ts
      if (i >= frames) return resolve()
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

/** 一个场景的一个量法：warm 预热（不记数）、interval 连续驱动量帧间隔、js 一帧一个动作量 JS 时间（GPU 臂另量完成）。 */
async function phase(scene: Scene, kind: 'warm' | 'interval' | 'js') {
  if (!session) throw new Error('先 setup')
  const { step, frames, draw, done } = session
  draw()
  await nextFrame()
  await macrotask()
  await nextFrame()
  const pace = scene === 'live' ? 16 : 0
  if (kind === 'warm') {
    await jsTime(step[scene], pace, Math.min(60, frames), done)
    return null
  }
  if (kind === 'interval') return { ...(await frameInterval(step[scene], frames)), frames }
  return { ...(await jsTime(step[scene], pace, frames, done)), frames }
}

async function env() {
  const adapter = await navigator.gpu?.requestAdapter()
  const gl = document.createElement('canvas').getContext('webgl2')
  const ext = gl?.getExtension('WEBGL_debug_renderer_info')
  return {
    dpr: window.devicePixelRatio,
    webgpu: adapter ? { vendor: adapter.info.vendor, architecture: adapter.info.architecture } : null,
    webgl: ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : null,
    session: session?.info ?? null,
  }
}

/**
 * 字清不清：同一帧（间距 80、30 行带字）三种画法各画一次，截一块有数字的区域，算边缘锐度（相邻像素亮度差的均值）与跟 Canvas2D 的逐像素差，
 * 并拼一张并排图（放大 4 倍、最近邻）。只用来审，不进基线。
 */
async function legibility(rect: { x: number; y: number; w: number; h: number }) {
  const dpr = window.devicePixelRatio || 1
  const region = {
    x: Math.round(rect.x * dpr),
    y: Math.round(rect.y * dpr),
    w: Math.round(rect.w * dpr),
    h: Math.round(rect.h * dpr),
  }
  const crops: { arm: Arm; data: ImageData }[] = []
  for (const arm of ['canvas2d', 'gl', 'webgpu'] as Arm[]) {
    await setup(arm, { bars: 600, rows: 30, spacing: 80, text: true })
    session!.draw()
    const copy = document.createElement('canvas')
    copy.width = region.w
    copy.height = region.h
    const ctx = copy.getContext('2d', { willReadFrequently: true })!
    // 同一个任务里画完就拷：WebGL / WebGPU 画布的内容在合成之前还在。
    ctx.drawImage(session!.canvas, region.x, region.y, region.w, region.h, 0, 0, region.w, region.h)
    crops.push({ arm, data: ctx.getImageData(0, 0, region.w, region.h) })
    teardown()
  }
  const luma = (d: Uint8ClampedArray, i: number) => 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
  const metrics = crops.map(({ arm, data }) => {
    const { width, height, data: d } = data
    let edge = 0
    let n = 0
    for (let y = 0; y < height - 1; y++)
      for (let x = 0; x < width - 1; x++) {
        const i = (y * width + x) * 4
        edge += Math.max(Math.abs(luma(d, i) - luma(d, i + 4)), Math.abs(luma(d, i) - luma(d, i + width * 4)))
        n++
      }
    const ref = crops[0].data.data
    let diff = 0
    for (let i = 0; i < d.length; i += 4) diff += Math.abs(luma(d, i) - luma(ref, i))
    return { arm, edgeSharpness: edge / n, meanAbsLumaDiffVsCanvas2d: diff / (d.length / 4) }
  })
  const scale = 4
  const sheet = document.createElement('canvas')
  const gap = 8
  sheet.width = (region.w * scale + gap) * crops.length
  sheet.height = region.h * scale
  const sctx = sheet.getContext('2d')!
  sctx.imageSmoothingEnabled = false
  sctx.fillStyle = '#000'
  sctx.fillRect(0, 0, sheet.width, sheet.height)
  crops.forEach(({ data }, k) => {
    const tmp = document.createElement('canvas')
    tmp.width = region.w
    tmp.height = region.h
    tmp.getContext('2d')!.putImageData(data, 0, 0)
    sctx.drawImage(tmp, k * (region.w * scale + gap), 0, region.w * scale, region.h * scale)
  })
  return { dpr, region, metrics, png: sheet.toDataURL('image/png') }
}

const bench = { setup, phase, env, teardown, legibility }
declare global {
  interface Window {
    fpBench: typeof bench
  }
}
window.fpBench = bench
