// SPDX-License-Identifier: AGPL-3.0-only
import { HeatGrid, heatLut, type HeatStop } from '../../src'
import * as THREE from 'three/webgpu'
import { HeatmapLayer, type HeatmapScene, type StageLayer } from '../../src/gpu'
import { mulberry32 } from './data'

// 盘口热力图的基准：一个 HeatGrid 里有 size 列（每列 1 秒、一列几十档挂单量，模拟的盘口），GPU 舞台画 800×450（软件 WebGL 下一帧几百毫秒，画面大了跑不完；GPU 的活跟总列数无关，要看的是 CPU 一侧随总列数涨不涨）。
// 应用里的热力图留的列数有上限（panels/heatmap/heatmap-painter.ts：实时 24 段、历史 16 段，每段 128 列），所以 1 万、10 万列是
// 超出实际的压力量；量的是「看同样多的列，总列数涨十倍，每帧涨多少」。
// 三个场景同 K 线：平移（每帧往历史挪 3 列）、缩放（100 → min(总列数, 3000) → 100 列）、实时（最后一列每 16 ms 重写一次）。
// 每帧做的事跟宿主一样：layer.update(scene)、清画布、stage.draw（画完拷进 2D 画布）。

/** 软件渲染（10-28 的跑法）每个场景只有 60 帧、画面 800×450；真显卡上用 FRAMES=300、1600×900（#1930）。 */
export const HEAT_FRAMES = 60
export const HEAT_SIZE = { width: 800, height: 450 }
const COLUMN_MS = 1000
/** 看得见多少档（价格窗口跟着画面正中那一列的中心走）。 */
const LEVELS = 120
const STOPS: HeatStop[] = [
  [0, '#18272e'],
  [0.2, '#0d5373'],
  [0.5, '#48a9d5'],
  [0.8, '#ffe100'],
  [1, '#a30700'],
]

/**
 * 跟 GpuStage（src/gpu/stage.ts）一样的舞台，只多一个 forceWebGL 开关：产品里写死 WebGL2（决策记录 0006，CPU 开销不到 WebGPU 后端的一半），
 * 消融要在同一份数据上比 three.js 的两个后端，所以基准里自己带一份，不动产品默认值（#1930）。
 */
class BenchStage {
  private readonly canvas = new OffscreenCanvas(1, 1)
  private readonly renderer: THREE.WebGPURenderer
  private ready = false
  backend = ''
  constructor(forceWebGL: boolean, onReady: () => void, onError: (error: unknown) => void) {
    this.renderer = new THREE.WebGPURenderer({
      canvas: this.canvas as unknown as HTMLCanvasElement,
      antialias: false,
      alpha: true,
      forceWebGL,
    })
    this.renderer.autoClear = false
    this.renderer.setPixelRatio(1)
    this.renderer.init().then(() => {
      this.ready = true
      this.backend = (this.renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'WebGPU' : 'WebGL2'
      onReady()
    }, onError)
  }
  draw(layer: StageLayer, target: CanvasRenderingContext2D, width: number, height: number, ratio: number) {
    if (!this.ready) return false
    const w = Math.round(width * ratio)
    const h = Math.round(height * ratio)
    if (w > this.canvas.width || h > this.canvas.height)
      this.renderer.setSize(Math.max(w, this.canvas.width), Math.max(h, this.canvas.height), false)
    const renderer = this.renderer
    renderer.setViewport(0, 0, w, h)
    renderer.setScissor(0, 0, w, h)
    renderer.setScissorTest(true)
    renderer.setClearColor(0x000000, 0)
    renderer.clear()
    layer.render(renderer)
    target.save()
    target.setTransform(1, 0, 0, 1, 0, 0)
    target.drawImage(this.canvas, 0, 0, w, h, 0, 0, w, h)
    target.restore()
    return true
  }
  /** 等 GPU 把已提交的命令执行完：WebGPU 后端等 queue，WebGL2 后端 gl.finish()（阻塞到完成）。 */
  async finish() {
    const backend = this.renderer.backend as unknown as {
      device?: { queue: { onSubmittedWorkDone: () => Promise<void> } }
      gl?: { finish: () => void }
    }
    if (backend.device) await backend.device.queue.onSubmittedWorkDone()
    else backend.gl?.finish()
  }
  dispose() {
    void this.renderer.dispose()
  }
}

/** 一列的盘口：中心档上下各 60 档，量按距离衰减再乘随机，偶尔一堵大墙。 */
export function book(center: number, rnd: () => number): [number, number][] {
  const out: [number, number][] = []
  for (let offset = -60; offset < 60; offset++) {
    const wall = rnd() < 0.02 ? 4 : 1
    out.push([center + offset, Math.round(rnd() * 60 * wall * (1 - Math.abs(offset) / 80))])
  }
  return out
}

/** 造 size 列：每列把 center 与盘口交给 onColumn。ChartGPU 的对照和 HeatGrid 走同一个生成器，数据逐位相同。 */
export function generateHeat(
  size: number,
  onColumn: (column: number, center: number, levels: [number, number][]) => void,
) {
  const rnd = mulberry32(5)
  const centers = new Float64Array(size + 1)
  let center = 5000
  for (let column = 0; column < size; column++) {
    center = Math.max(100, Math.round(center + (rnd() - 0.5) * 3 + 0.0005 * (5000 - center)))
    centers[column] = center
    onColumn(column, center, book(center, rnd))
  }
  return { centers, rnd }
}

export const HEAT_STOPS = STOPS
export const HEAT_LEVELS = LEVELS
export const HEAT_LOWER = 10
export const HEAT_UPPER = 80
export type HeatBackend = 'webgl' | 'webgpu'

export type HeatSession = {
  show: (visible: number) => void
  step: { pan: () => void; zoom: (visible: number) => void; live: (i: number) => void }
  dispose: () => void
  /** 等这一帧的 GPU 命令执行完。 */
  done: () => Promise<void>
  /** layer.update（CPU 一侧：换算瓦片位置、重传改了的瓦片）累计耗时。 */
  updateMs: () => number
}

export async function setupHeatmap(
  host: HTMLElement,
  size: number,
  backend: HeatBackend = 'webgl',
  { width: WIDTH, height: HEIGHT } = HEAT_SIZE,
): Promise<HeatSession & { backend: string }> {
  const ratio = window.devicePixelRatio || 1
  const canvas = document.createElement('canvas')
  canvas.style.width = `${WIDTH}px`
  canvas.style.height = `${HEIGHT}px`
  canvas.width = Math.round(WIDTH * ratio)
  canvas.height = Math.round(HEIGHT * ratio)
  host.append(canvas)
  const g = canvas.getContext('2d')!
  const stage = await new Promise<BenchStage>((resolve, reject) => {
    const made: BenchStage = new BenchStage(backend === 'webgl', () => resolve(made), reject)
  })
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(STOPS))
  const spans = Math.ceil(size / 128) + 2
  const grid = new HeatGrid(COLUMN_MS, spans)
  const { centers, rnd } = generateHeat(size, (column, center, levels) =>
    grid.write(column, levels, center - 1, center + 1, center),
  )
  const liveBooks = Array.from({ length: 300 }, () => book(centers[size - 1], rnd))
  let right = size + 4.5
  let visible = 200
  let spent = 0
  const draw = () => {
    const left = right - visible
    const middle = Math.min(size - 1, Math.max(0, Math.round((left + right) / 2)))
    const at = centers[middle]
    const scene: HeatmapScene = {
      width: WIDTH,
      height: HEIGHT,
      left: left * COLUMN_MS,
      right: right * COLUMN_MS,
      bottom: at - LEVELS / 2,
      top: at + LEVELS / 2,
      lower: 10,
      upper: 80,
      grids: [grid],
      extend: null,
      rects: [],
      bubbles: [],
      background: '#141311',
      buy: '#2ecc71',
      sell: '#e74c3c',
    }
    const began = performance.now()
    layer.update(scene)
    spent += performance.now() - began
    g.clearRect(0, 0, canvas.width, canvas.height)
    if (!stage.draw(layer, g, WIDTH, HEIGHT, ratio)) throw new Error('GPU 舞台没画')
  }
  return {
    backend: stage.backend,
    done: () => stage.finish(),
    updateMs: () => spent,
    show(next) {
      visible = next
      right = size + 4.5
      draw()
    },
    step: {
      pan() {
        right -= 3
        draw()
      },
      zoom(next) {
        visible = next
        draw()
      },
      live(i) {
        grid.write(size - 1, liveBooks[i], centers[size - 1] - 1, centers[size - 1] + 1, centers[size - 1])
        draw()
      },
    },
    dispose() {
      stage.dispose()
      canvas.remove()
    },
  }
}
