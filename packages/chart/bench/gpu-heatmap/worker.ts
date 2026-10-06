import * as THREE from 'three/webgpu'
import { LadderData, drawLadder } from './ladder'
import { POOL_SIZE, wallClock, type FromWorker, type Samples, type ToWorker } from './protocol'
import { aimCamera, appendedPanel, backendName, buildPanel, disposePanel, makeLut, renderShared } from './scene'
import { APPEND_MS, PanelData } from './workload'

// 画图 Worker：数据和画图都在这里，自己挂 rAF（专用 Worker 也有 requestAnimationFrame），主线程只发「输入」时间。
// 主线程忙的时候这里的帧受不受影响，就是这次要量的。

type Scope = {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  requestAnimationFrame(callback: (time: number) => void): number
  cancelAnimationFrame(handle: number): void
}
const scope = self as unknown as Scope
const post = (message: FromWorker, transfer: Transferable[] = []) => scope.postMessage(message, transfer)

type Setup = Extract<ToWorker, { type: 'setup' }>
type Job = {
  backend: string
  /** 追加一列（热力）。 */
  append(): void
  /** 画一帧。input 是这一帧用到的主线程输入时间；advance 为 false 时不推进数据（截图核对用）。 */
  draw(time: number, input: number | null, advance: boolean): void
  dispose(): void
}

async function heatJob(setup: Setup): Promise<Job> {
  const panels = setup.rects.map((_, index) => new PanelData(0x5eed + index))
  const lut = makeLut()
  const items = panels.map((panel, index) => buildPanel(panel, setup.rects[index], lut))
  const append = () => panels.forEach((panel, index) => appendedPanel(items[index], panel, panel.append().moved))
  const release = () => { for (const item of items) disposePanel(item); lut.dispose() }

  if (setup.mode === 'shared') {
    const renderer = new THREE.WebGPURenderer({ canvas: setup.canvases[0] as unknown as HTMLCanvasElement, antialias: false, forceWebGL: true })
    await renderer.init()
    renderer.setPixelRatio(setup.dpr)
    renderer.setSize(setup.stage.width, setup.stage.height, false)
    renderer.autoClear = false
    return {
      backend: backendName(renderer),
      append,
      draw: (time) => renderShared(renderer, items, panels, time),
      dispose() { release(); renderer.dispose() },
    }
  }

  // pool：面板按序号固定借同一个上下文（照 Perspective 的 ContextPool：粘住，缓冲与纹理才一直有效）。
  // 同一布局里面板一样大，每块 OffscreenCanvas 只在开头定一次尺寸。
  const { width, height } = setup.rects[0]
  const surfaces = Array.from({ length: Math.min(POOL_SIZE, panels.length) }, () => new OffscreenCanvas(1, 1))
  const renderers = await Promise.all(surfaces.map(async (canvas) => {
    const renderer = new THREE.WebGPURenderer({ canvas: canvas as unknown as HTMLCanvasElement, antialias: false, forceWebGL: true })
    await renderer.init()
    renderer.setPixelRatio(setup.dpr)
    renderer.setSize(width, height, false)
    return renderer
  }))
  return {
    backend: `${backendName(renderers[0])} × ${renderers.length}`,
    append,
    draw(time, input) {
      const bitmaps = items.map((item, index) => {
        const slot = index % renderers.length
        aimCamera(item, panels[index], time)
        renderers[slot].render(item.scene, item.camera)
        return surfaces[slot].transferToImageBitmap()
      })
      post({ type: 'frame', bitmaps, input }, bitmaps)
    },
    dispose() { release(); for (const renderer of renderers) renderer.dispose() },
  }
}

function ladderJob(setup: Setup): Job {
  const ladders = setup.rects.map((_, index) => new LadderData(0x5eed + index))
  const contexts = setup.canvases.map((canvas, index) => {
    const rect = setup.rects[index]
    canvas.width = Math.round(rect.width * setup.dpr)
    canvas.height = Math.round(rect.height * setup.dpr)
    const g = canvas.getContext('2d')!
    g.setTransform(setup.dpr, 0, 0, setup.dpr, 0, 0)
    return g
  })
  return {
    backend: 'Canvas2D（OffscreenCanvas）',
    append() {},
    draw(_time, _input, advance) {
      ladders.forEach((ladder, index) => {
        if (advance) ladder.step()
        drawLadder(contexts[index], ladder, setup.rects[index].width, setup.rects[index].height)
      })
    },
    dispose() {},
  }
}

let job: Job | null = null
let mode: Setup['mode'] = 'shared'
let handle = 0
let measuring = false
let samples: Samples = { cpu: [], frames: [], latency: [] }
/** 主线程最近一次、还没画进帧里的输入时间。 */
let input: number | null = null
let last = 0
let appendedAt = -1

function loop(time: number) {
  handle = scope.requestAnimationFrame(loop)
  if (!job) return
  if (appendedAt < 0) appendedAt = time
  const begin = performance.now()
  while (time - appendedAt >= APPEND_MS) {
    appendedAt += APPEND_MS
    job.append()
  }
  const used = input
  input = null
  job.draw(time, used, true)
  const spent = performance.now() - begin
  if (measuring) {
    samples.cpu.push(spent)
    samples.frames.push(time - last)
    // pool 模式的帧要等主线程贴上去才算出图，延迟在主线程那边量。
    if (used !== null && mode !== 'pool') samples.latency.push(wallClock() - used)
  }
  last = time
}

scope.onmessage = async ({ data: message }) => {
  switch (message.type) {
    case 'setup':
      try {
        mode = message.mode
        job = message.mode === 'ladder' ? ladderJob(message) : await heatJob(message)
        post({ type: 'ready', backend: job.backend })
        if (message.still) job.draw(750, null, false)
        else handle = scope.requestAnimationFrame(loop)
      } catch (error) {
        post({ type: 'error', message: error instanceof Error ? error.message : String(error) })
      }
      break
    case 'input':
      input = message.at
      break
    case 'measure':
      samples = { cpu: [], frames: [], latency: [] }
      measuring = true
      break
    case 'collect':
      measuring = false
      post({ type: 'stats', samples })
      break
    case 'dispose':
      scope.cancelAnimationFrame(handle)
      job?.dispose()
      job = null
      post({ type: 'disposed' })
      break
  }
}
