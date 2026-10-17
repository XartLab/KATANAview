// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'
import { LadderData, drawLadder } from './ladder'
// Worker 内联成 blob：测试页打成一个 HTML 发布，没有单独的 Worker 文件可拉。
import BenchWorker from './worker.ts?worker&inline'
import { wallClock, type FromWorker, type Samples, type ToWorker, type WorkerMode } from './protocol'
import {
  aimCamera,
  appendedPanel,
  backendName,
  buildPanel,
  disposePanel,
  makeLut,
  renderShared,
  type Panel3,
} from './scene'
import {
  BUY_COLOR,
  COLS,
  ROWS,
  SELL_COLOR,
  STAGE,
  VIEW_COLS,
  VIEW_ROWS,
  colormap,
  view,
  type PanelData,
  type Rect,
} from './workload'

// 各种画法。主线程的画法拿同样的面板数据与视图，搭好后每帧调 render，有新列时调 appended；
// Worker 的画法数据和画图都在 Worker 里，自己挂 rAF、自己量，主线程每帧只发一个「输入」时间。

export type ArmRun = {
  /** 实际用上的后端，写进结果。 */
  backend: string
  /** 画图在哪个线程。Worker 画法自己追加数据、自己量。 */
  thread: 'main' | 'worker'
  appended(panel: number, slot: number, moved: readonly number[]): void
  render(time: number): void
  /** Worker 画法：一个「输入」到了（墙钟时间），马上转给 Worker。主线程画法的输入由跑法自己记。 */
  input?(at: number): void
  /** Worker 画法：从现在起量。 */
  measure?(): void
  /** Worker 画法：交出量到的样本。 */
  collect?(): Promise<Samples>
  dispose(): void | Promise<void>
}

export type Arm = {
  id: string
  label: string
  /** 搭不起来（这台机器不支持）时返回原因。still：只画一帧、不推进数据（截图核对用）。 */
  setup(
    stage: HTMLElement,
    panels: readonly PanelData[],
    rects: readonly Rect[],
    still: boolean,
  ): Promise<ArmRun | string>
}

const dpr = () => window.devicePixelRatio || 1

function placeCanvas(stage: HTMLElement, rect: Rect): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  Object.assign(canvas.style, {
    position: 'absolute',
    left: `${rect.x}px`,
    top: `${rect.y}px`,
    width: `${rect.width}px`,
    height: `${rect.height}px`,
  })
  stage.append(canvas)
  return canvas
}

// ---------- Canvas2D：热力光栅缓存在离屏画布上，有新列只补那一列；每帧 drawImage，气泡每帧重画 ----------

function canvas2d(): Arm {
  return {
    id: 'canvas2d',
    label: 'Canvas2D（光栅缓存）',
    async setup(stage, panels, rects) {
      const lut = new Uint32Array(colormap().buffer)
      const views = panels.map((panel, index) => {
        const rect = rects[index]
        const canvas = placeCanvas(stage, rect)
        canvas.width = Math.round(rect.width * dpr())
        canvas.height = Math.round(rect.height * dpr())
        const ctx = canvas.getContext('2d', { alpha: false })!
        const cache = document.createElement('canvas')
        cache.width = COLS
        cache.height = ROWS
        const cacheCtx = cache.getContext('2d')!
        // 光栅第 y 行是价位 ROWS - 1 - y（最低价在下）。
        const full = cacheCtx.createImageData(COLS, ROWS)
        const pixels = new Uint32Array(full.data.buffer)
        for (let row = 0; row < ROWS; row += 1) {
          for (let col = 0; col < COLS; col += 1)
            pixels[(ROWS - 1 - row) * COLS + col] = lut[panel.heat[row * COLS + col]]
        }
        cacheCtx.putImageData(full, 0, 0)
        const column = cacheCtx.createImageData(1, ROWS)
        return { canvas, ctx, cache, cacheCtx, column, columnPixels: new Uint32Array(column.data.buffer), rect }
      })
      return {
        backend: 'Canvas2D',
        thread: 'main',
        appended(index, slot) {
          const item = views[index]
          const heat = panels[index].heat
          for (let row = 0; row < ROWS; row += 1) item.columnPixels[ROWS - 1 - row] = lut[heat[row * COLS + slot]]
          item.cacheCtx.putImageData(item.column, slot, 0)
        },
        render(time) {
          views.forEach((item, index) => {
            const panel = panels[index]
            const { left, bottom } = view(panel, time)
            const { ctx, rect } = item
            const width = item.canvas.width
            const height = item.canvas.height
            ctx.imageSmoothingEnabled = false
            const sourceY = ROWS - bottom - VIEW_ROWS
            const start = ((left % COLS) + COLS) % COLS
            const first = Math.min(VIEW_COLS, COLS - start)
            ctx.drawImage(item.cache, start, sourceY, first, VIEW_ROWS, 0, 0, (first / VIEW_COLS) * width, height)
            if (first < VIEW_COLS) {
              ctx.drawImage(
                item.cache,
                0,
                sourceY,
                VIEW_COLS - first,
                VIEW_ROWS,
                (first / VIEW_COLS) * width,
                0,
                ((VIEW_COLS - first) / VIEW_COLS) * width,
                height,
              )
            }
            const scaleX = width / VIEW_COLS
            const scaleY = height / VIEW_ROWS
            const ratio = width / rect.width
            for (const buy of [true, false]) {
              ctx.beginPath()
              for (const bubble of panel.bubbles) {
                if (bubble.buy !== buy) continue
                const x = (bubble.col + 0.5 - left) * scaleX
                const y = height - (bubble.row - bottom) * scaleY
                const r = bubble.radius * ratio
                if (x < -r || x > width + r || y < -r || y > height + r) continue
                ctx.moveTo(x + r, y)
                ctx.arc(x, y, r, 0, Math.PI * 2)
              }
              ctx.globalAlpha = 0.85
              ctx.fillStyle = buy ? BUY_COLOR : SELL_COLOR
              ctx.fill()
              ctx.globalAlpha = 1
            }
          })
        },
        dispose() {
          for (const item of views) item.canvas.remove()
        },
      }
    },
  }
}

// ---------- three.js：场景在 scene.ts；这里只管渲染器与画布怎么摆 ----------

async function webgpuAvailable(): Promise<string | null> {
  if (!('gpu' in navigator)) return '这个浏览器没有 WebGPU（navigator.gpu 不存在）'
  const adapter = await (navigator as Navigator & { gpu: { requestAdapter(): Promise<unknown> } }).gpu.requestAdapter()
  return adapter ? null : '拿不到 WebGPU 适配器'
}

function threeRun(
  panels: readonly PanelData[],
  items: Panel3[],
  renderers: THREE.WebGPURenderer[],
  draw: (time: number) => void,
  canvases: HTMLCanvasElement[],
  lut: THREE.DataTexture,
): ArmRun {
  return {
    backend: backendName(renderers[0]),
    thread: 'main',
    appended(index, _slot, moved) {
      appendedPanel(items[index], panels[index], moved)
    },
    render: draw,
    dispose() {
      for (const item of items) disposePanel(item)
      lut.dispose()
      // three 的 WebGPU 渲染器 dispose 是异步的；拆掉时不等它。
      for (const renderer of renderers) void renderer.dispose()
      for (const canvas of canvases) canvas.remove()
    },
  }
}

/** 每个面板一块画布、一个渲染器（KATANAview 实测过的那种结构，留作对照）。 */
function perPanel(forceWebGL: boolean): Arm {
  return {
    id: forceWebGL ? 'webgl-per-panel' : 'webgpu-per-panel',
    label: `three.js ${forceWebGL ? 'WebGL2' : 'WebGPU'}，每面板一个渲染器`,
    async setup(stage, panels, rects) {
      if (!forceWebGL) {
        const reason = await webgpuAvailable()
        if (reason) return reason
      }
      const lut = makeLut()
      const canvases = rects.map((rect) => placeCanvas(stage, rect))
      const renderers = await Promise.all(
        canvases.map(async (canvas, index) => {
          const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL })
          await renderer.init()
          renderer.setPixelRatio(dpr())
          renderer.setSize(rects[index].width, rects[index].height, false)
          return renderer
        }),
      )
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      return threeRun(
        panels,
        items,
        renderers,
        (time) => {
          items.forEach((item, index) => {
            aimCamera(item, panels[index], time)
            renderers[index].render(item.scene, item.camera)
          })
        },
        canvases,
        lut,
      )
    },
  }
}

/** 一个渲染器（一个 GPU 设备），每个面板一块画布，用 CanvasTarget 轮流画。只有 WebGPU 后端支持。 */
function multiCanvas(): Arm {
  return {
    id: 'webgpu-multi-canvas',
    label: 'three.js WebGPU，一个渲染器、每面板一块画布',
    async setup(stage, panels, rects) {
      const reason = await webgpuAvailable()
      if (reason) return reason
      const lut = makeLut()
      const renderer = new THREE.WebGPURenderer({ antialias: false })
      await renderer.init()
      const canvases = rects.map((rect) => placeCanvas(stage, rect))
      const targets = canvases.map((canvas, index) => {
        const target = new THREE.CanvasTarget(canvas)
        target.setPixelRatio(dpr())
        target.setSize(rects[index].width, rects[index].height, false)
        return target
      })
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      const run = threeRun(
        panels,
        items,
        [renderer],
        (time) => {
          items.forEach((item, index) => {
            aimCamera(item, panels[index], time)
            renderer.setCanvasTarget(targets[index])
            renderer.render(item.scene, item.camera)
          })
        },
        canvases,
        lut,
      )
      const dispose = run.dispose
      return {
        ...run,
        dispose() {
          for (const target of targets) target.dispose()
          void dispose()
        },
      }
    },
  }
}

/** 整个工作区一块画布，每个面板用 viewport + scissor 各画一块（three.js webgl_multiple_elements 的做法）。 */
function sharedCanvas(forceWebGL: boolean): Arm {
  return {
    id: forceWebGL ? 'webgl-shared' : 'webgpu-shared',
    label: `three.js ${forceWebGL ? 'WebGL2' : 'WebGPU'}，整个工作区一块画布`,
    async setup(stage, panels, rects) {
      if (!forceWebGL) {
        const reason = await webgpuAvailable()
        if (reason) return reason
      }
      const lut = makeLut()
      const canvas = placeCanvas(stage, { x: 0, y: 0, ...STAGE })
      const renderer = new THREE.WebGPURenderer({ canvas, antialias: false, forceWebGL })
      await renderer.init()
      renderer.setPixelRatio(dpr())
      renderer.setSize(STAGE.width, STAGE.height, false)
      renderer.autoClear = false
      const items = panels.map((panel, index) => buildPanel(panel, rects[index], lut))
      return threeRun(panels, items, [renderer], (time) => renderShared(renderer, items, panels, time), [canvas], lut)
    },
  }
}

// ---------- DOM 梯子 + 磁带（Canvas2D），主线程画：跟现在的市场深度、智能磁带一样 ----------

function ladderMain(): Arm {
  return {
    id: 'ladder-main',
    label: 'DOM + 磁带 Canvas2D，主线程',
    async setup(stage, _panels, rects, still) {
      const ladders = rects.map((_, index) => new LadderData(0x5eed + index))
      const canvases = rects.map((rect) => placeCanvas(stage, rect))
      const contexts = canvases.map((canvas, index) => {
        canvas.width = Math.round(rects[index].width * dpr())
        canvas.height = Math.round(rects[index].height * dpr())
        const g = canvas.getContext('2d', { alpha: false })!
        g.setTransform(dpr(), 0, 0, dpr(), 0, 0)
        return g
      })
      return {
        backend: 'Canvas2D',
        thread: 'main',
        appended() {},
        render() {
          ladders.forEach((ladder, index) => {
            if (!still) ladder.step()
            drawLadder(contexts[index], ladder, rects[index].width, rects[index].height)
          })
        },
        dispose() {
          for (const canvas of canvases) canvas.remove()
        },
      }
    },
  }
}

// ---------- Worker：照 Perspective viewer-charts 的做法，画图挪出主线程 ----------

function waitFor<T extends FromWorker['type']>(
  worker: Worker,
  ...types: T[]
): Promise<Extract<FromWorker, { type: T }>> {
  return new Promise((resolve) => {
    const listen = ({ data }: MessageEvent<FromWorker>) => {
      if (!(types as string[]).includes(data.type)) return
      worker.removeEventListener('message', listen)
      resolve(data as Extract<FromWorker, { type: T }>)
    }
    worker.addEventListener('message', listen)
  })
}

function workerArm(mode: WorkerMode): Arm {
  const labels: Record<WorkerMode, [string, string]> = {
    shared: ['webgl-worker-shared', 'three.js WebGL2，Worker 里一块画布盖住工作区'],
    pool: ['webgl-worker-pool', 'three.js WebGL2，Worker 里上下文池 + 位图贴回各面板'],
    ladder: ['ladder-worker', 'DOM + 磁带 Canvas2D，Worker'],
  }
  const [id, label] = labels[mode]
  return {
    id,
    label,
    async setup(stage, _panels, rects, still) {
      if (typeof OffscreenCanvas === 'undefined' || !('transferControlToOffscreen' in HTMLCanvasElement.prototype))
        return '这个浏览器没有 OffscreenCanvas'
      const worker: Worker = new BenchWorker({ name: `bench-${mode}` })
      // shared：一块盖住舞台的画布；ladder：每面板一块，都交给 Worker 画。pool：画布留在主线程，用 bitmaprenderer 贴 Worker 传回的位图。
      const canvases =
        mode === 'shared'
          ? [placeCanvas(stage, { x: 0, y: 0, ...STAGE })]
          : rects.map((rect) => placeCanvas(stage, rect))
      const offscreen = mode === 'pool' ? [] : canvases.map((canvas) => canvas.transferControlToOffscreen())
      const presenters =
        mode === 'pool'
          ? canvases.map((canvas, index) => {
              canvas.width = Math.round(rects[index].width * dpr())
              canvas.height = Math.round(rects[index].height * dpr())
              return canvas.getContext('bitmaprenderer')!
            })
          : []

      // pool 模式的帧要贴到主线程的画布上才算出图：帧间隔与延迟在这里量。
      let measuring = false
      let lastPresent = 0
      const presented: Samples = { cpu: [], frames: [], latency: [] }
      worker.addEventListener('message', ({ data }: MessageEvent<FromWorker>) => {
        if (data.type !== 'frame') return
        data.bitmaps.forEach((bitmap, index) => presenters[index].transferFromImageBitmap(bitmap))
        const now = performance.now()
        if (measuring) {
          presented.frames.push(now - lastPresent)
          const done = wallClock()
          for (const at of data.inputs) presented.latency.push(done - at)
        }
        lastPresent = now
      })

      const message: ToWorker = {
        type: 'setup',
        mode,
        rects: [...rects],
        stage: STAGE,
        dpr: dpr(),
        canvases: offscreen,
        still,
      }
      const answer = waitFor(worker, 'ready', 'error')
      worker.postMessage(message, offscreen)
      const reply = await answer
      const release = () => {
        worker.terminate()
        for (const canvas of canvases) canvas.remove()
      }
      if (reply.type === 'error') {
        release()
        return `Worker 里搭不起来：${reply.message}`
      }
      return {
        backend: reply.backend,
        thread: 'worker',
        appended() {},
        render() {},
        input(at) {
          worker.postMessage({ type: 'input', at } satisfies ToWorker)
        },
        measure() {
          measuring = true
          lastPresent = performance.now()
          worker.postMessage({ type: 'measure' } satisfies ToWorker)
        },
        async collect() {
          measuring = false
          const answer = waitFor(worker, 'stats')
          worker.postMessage({ type: 'collect' } satisfies ToWorker)
          const { samples } = await answer
          return mode === 'pool' ? { cpu: samples.cpu, frames: presented.frames, latency: presented.latency } : samples
        },
        async dispose() {
          const answer = waitFor(worker, 'disposed')
          worker.postMessage({ type: 'dispose' } satisfies ToWorker)
          await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 1000))])
          release()
        },
      }
    },
  }
}

export const ARMS: readonly Arm[] = [
  canvas2d(),
  perPanel(false),
  multiCanvas(),
  sharedCanvas(false),
  sharedCanvas(true),
  workerArm('shared'),
  workerArm('pool'),
  ladderMain(),
  workerArm('ladder'),
]

/** 这一轮（#24：画图要不要搬出主线程）默认量的画法；其余的 0006 已经量过，要重量用 ?arms=。 */
// 第一次量（2026-10-07，au-5090）已经看清：webgl-worker-pool 在主线程忙时帧间隔 p95 到 30–42ms，不考虑了；
// 这次只比主线程与 Worker（整块画布交给 Worker）。发布的测试页收不到 ?arms=，默认就是这四种。
export const DEFAULT_ARMS = ['webgl-shared', 'webgl-worker-shared', 'ladder-main', 'ladder-worker']
