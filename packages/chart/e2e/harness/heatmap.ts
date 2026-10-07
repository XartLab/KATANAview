import { heatLut } from '../../src'
import { GpuStage, HeatmapLayer, type HeatmapScene } from '../../src/gpu'
import { SCENE, STOPS } from './heatmap-scene'

// 热力图 GPU 层的测试台：一块 400 × 300 的舞台、一层热力图，喂一组已知的挂单量（heatmap-scene.ts），测试读像素核对颜色。

export type HeatHarness = {
  /** 按 scene 画一帧（不传就用 SCENE），画完马上把画布抄到 2D 画布上，返回之后能读像素。 */
  draw(patch?: Partial<HeatmapScene>): Promise<void>
  /** 读一个点的颜色（CSS 像素坐标）：[r, g, b, a]。 */
  pixel(x: number, y: number): [number, number, number, number]
}

const canvas = document.getElementById('stage') as HTMLCanvasElement
const ratio = window.devicePixelRatio || 1
const copy = document.createElement('canvas')
copy.width = Math.round(400 * ratio)
copy.height = Math.round(300 * ratio)
const copied = copy.getContext('2d', { willReadFrequently: true })!

const ready = new Promise<GpuStage>((resolve, reject) => {
  const stage: GpuStage = new GpuStage(canvas, { width: 400, height: 300, ratio }, () => resolve(stage), reject)
})
const layer = new HeatmapLayer()
layer.setPalette(heatLut(STOPS))

const harness: HeatHarness = {
  async draw(patch = {}) {
    const stage = await ready
    stage.add(layer)
    stage.place(layer, { x: 0, y: 0, width: 400, height: 300 })
    layer.update({ ...SCENE, ...patch })
    stage.invalidate()
    stage.frame()
    copied.clearRect(0, 0, copy.width, copy.height)
    copied.drawImage(canvas, 0, 0)
  },
  pixel(x, y) {
    const data = copied.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data
    return [data[0], data[1], data[2], data[3]]
  },
}

Object.assign(window, { heat: harness })
