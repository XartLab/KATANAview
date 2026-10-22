// SPDX-License-Identifier: AGPL-3.0-only
import { PerspectiveCamera, Vector3 } from 'three/webgpu'
import { heatLut } from '../../src'
import { GpuStage, HeatmapLayer, placeCamera, type HeatCamera, type HeatmapScene } from '../../src/gpu'
import { SCENE, STOPS } from './heatmap-scene'

// 热力图 GPU 层的测试台：一个 GPU 舞台、两块面板画布（400 × 300 与 200 × 150），各挂一层热力图，喂一组已知的挂单量
// （heatmap-scene.ts），测试读面板画布的像素核对颜色。舞台把每层画完拷进面板画布，跟画图 Worker 里一样。

/** 对 SCENE 的改动。测试经 JSON 传进来，传不了格子，所以「现在」往右延伸只给列与起点，格子就是 SCENE 那一层。 */
export type HeatPatch = Omit<Partial<HeatmapScene>, 'extend'> & { extend?: { column: number; from: number } | null }

export type HeatHarness = {
  /** 按 scene 画主面板（不传就用 SCENE），返回之后能读像素。 */
  draw(patch?: HeatPatch): Promise<void>
  /** 先画主面板、再用同一个舞台画第二块面板（second 是它的 scene 改动），两块各留各的画面。 */
  drawBoth(patch: HeatPatch, second: HeatPatch): Promise<void>
  /** 读一个点的颜色（CSS 像素坐标）：[r, g, b, a]；panel 1 是第二块。 */
  pixel(x: number, y: number, panel?: 0 | 1): [number, number, number, number]
  /** 每一列（CSS 像素）从上往下第一个不是底色的点在哪；整列都是底色给 null。看 3D 地形的轮廓用。 */
  profile(background: string, panel?: 0 | 1): (number | null)[]
  /**
   * 3D：场景里的一点（x 时间、y 高度、z 是负的档，单位都是画面的 CSS 像素，见 heatmap-terrain.ts）按这个镜头投到画面的哪
   * （CSS 像素，原点左上），与那个远近上一个场景单位是几像素。
   */
  project(camera: HeatCamera, point: [number, number, number], panel?: 0 | 1): [number, number, number]
  /** 往 SCENE 那层格子里重写一列（档 → 量），看当前盘口变了以后的画面。 */
  write(column: number, levels: [number, number][]): void
}

const ratio = window.devicePixelRatio || 1
const panels = [document.getElementById('stage'), document.getElementById('second')].map((element) => {
  const canvas = element as HTMLCanvasElement
  const width = canvas.clientWidth
  const height = canvas.clientHeight
  canvas.width = Math.round(width * ratio)
  canvas.height = Math.round(height * ratio)
  const layer = new HeatmapLayer()
  layer.setPalette(heatLut(STOPS))
  return { width, height, layer, g: canvas.getContext('2d', { willReadFrequently: true })! }
})

const ready = new Promise<GpuStage>((resolve, reject) => {
  const stage: GpuStage = new GpuStage(() => resolve(stage), reject)
})

async function paint(index: 0 | 1, patch: HeatPatch) {
  const stage = await ready
  const { width, height, layer, g } = panels[index]
  const { extend, ...rest } = patch
  layer.update({ ...SCENE, width, height, ...rest, extend: extend ? { grid: SCENE.grids[0], ...extend } : null })
  g.clearRect(0, 0, g.canvas.width, g.canvas.height)
  if (!stage.draw(layer, g, width, height, ratio)) throw new Error('GPU 舞台没画')
}

const harness: HeatHarness = {
  async draw(patch = {}) {
    await paint(0, patch)
  },
  async drawBoth(patch, second) {
    await paint(0, patch)
    await paint(1, second)
  },
  pixel(x, y, panel = 0) {
    const data = panels[panel].g.getImageData(Math.round(x * ratio), Math.round(y * ratio), 1, 1).data
    return [data[0], data[1], data[2], data[3]]
  },
  profile(background, panel = 0) {
    const { width, height, g } = panels[panel]
    const bg = [1, 3, 5].map((at) => Number.parseInt(background.slice(at, at + 2), 16))
    const out: (number | null)[] = []
    for (let x = 0; x < width; x += 1) {
      const column = g.getImageData(Math.round((x + 0.5) * ratio), 0, 1, Math.round(height * ratio)).data
      let top: number | null = null
      for (let y = 0; y < column.length / 4; y += 1) {
        if (bg.some((value, index) => Math.abs(column[y * 4 + index] - value) > 6)) {
          top = y / ratio
          break
        }
      }
      out.push(top)
    }
    return out
  },
  write(column, levels) {
    SCENE.grids[0].write(column, levels, 99, 101, 100)
  },
  project(camera, point, panel = 0) {
    const { width, height } = panels[panel]
    const eye = new PerspectiveCamera()
    placeCamera(eye, camera, width, height)
    const at = new Vector3(...point)
    const depth = -at.clone().applyMatrix4(eye.matrixWorldInverse).z
    const screen = at.project(eye)
    return [
      ((screen.x + 1) / 2) * width,
      ((1 - screen.y) / 2) * height,
      height / (2 * depth * Math.tan(((eye.fov / 2) * Math.PI) / 180)),
    ]
  },
}

Object.assign(window, { heat: harness })
