// SPDX-License-Identifier: AGPL-3.0-only
import { TERRAIN_HEIGHT, groundProjector, type HeatCamera } from '@katanaview/chart/gpu'
import { describe, expect, it } from 'vite-plus/test'
import {
  MAX_DISTANCE,
  MAX_PITCH,
  MIN_DISTANCE,
  MIN_PITCH,
  defaultCamera,
  dolly,
  groundDrag,
  orbit,
} from './heatmap-camera'

const DEFAULT_CAMERA = defaultCamera(800, 600)
/** 默认镜头下地形离画面四边留的边距（CSS 像素）。 */
const PADDING = 24

/** 地形的角在画面上的外框（画面 width × height，地面就是那一块：x 0–width，z −height–0；lift 是上方那四个角多高）。 */
const frame = (camera: HeatCamera, width: number, height: number, lift: number) => {
  const { project } = groundProjector(camera, width, height)
  const points = [0, lift].flatMap((y) =>
    [
      [0, 0],
      [width, 0],
      [0, -height],
      [width, -height],
    ].map(([x, z]) => project(x, y, z)),
  )
  expect(points.every((point) => point !== null)).toBe(true)
  const xs = points.map((point) => point![0])
  const ys = points.map((point) => point![1])
  return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) }
}

describe('热力图 3D 的镜头', () => {
  it('默认镜头按面板长宽比摆：宽、方、窄高、小的面板里，整块地形（地面连同最高的墙）都在画面里、居中，不空出一大圈', () => {
    for (const [width, height] of [
      [1600, 300],
      [1200, 500],
      [800, 600],
      [600, 600],
      [360, 700],
      [300, 900],
      [300, 200],
    ]) {
      const camera = defaultCamera(width, height)
      const box = frame(camera, width, height, TERRAIN_HEIGHT * height)
      // 地面四个角与最高的墙顶都在画面里，离四边留出边距。
      expect(Math.min(box.left, box.top)).toBeGreaterThan(PADDING - 1)
      expect(Math.max(box.right - width, box.bottom - height)).toBeLessThan(1 - PADDING)
      // 是放得下的最近那个：有一边贴着边距。
      expect(Math.min(box.left, box.top, width - box.right, height - box.bottom) - PADDING).toBeLessThan(1)
      // 目标点在地面中间那一块；没顶到那一块的边时，外框在画面上居中。
      const { x, z } = camera.target
      expect([x, z].every((value) => value >= 0.25 && value <= 0.75)).toBe(true)
      if ([x, z].every((value) => value > 0.25 && value < 0.75)) {
        expect(Math.abs(box.left + box.right - width) / 2).toBeLessThan(1)
        expect(Math.abs(box.top + box.bottom - height) / 2).toBeLessThan(1)
      }
    }
    // 窄高的面板离得远、宽的离得近（距离按画面对角线算）；朝向都一样。
    expect(defaultCamera(360, 700).distance).toBeGreaterThan(defaultCamera(800, 600).distance)
    expect(defaultCamera(1600, 300).distance).toBeLessThan(defaultCamera(800, 600).distance)
    expect(defaultCamera(360, 700)).toMatchObject({ yaw: DEFAULT_CAMERA.yaw, pitch: DEFAULT_CAMERA.pitch })
    // 还没量到画面时给个有限的镜头，不算出 NaN。
    const unsized = defaultCamera(0, 0)
    expect([unsized.distance, unsized.target.x, unsized.target.z].every(Number.isFinite)).toBe(true)
  })

  it('拖动转镜头：往右拖镜头往左绕（地形看着往右转），往下拖镜头升高；俯角有上下限', () => {
    const turned = orbit(DEFAULT_CAMERA, 100, 0, 400)
    expect(turned.yaw).toBeLessThan(DEFAULT_CAMERA.yaw)
    expect(turned.pitch).toBe(DEFAULT_CAMERA.pitch)
    expect(orbit(DEFAULT_CAMERA, 0, 50, 400).pitch).toBeGreaterThan(DEFAULT_CAMERA.pitch)
    expect(orbit(DEFAULT_CAMERA, 0, 10_000, 400).pitch).toBe(MAX_PITCH)
    expect(orbit(DEFAULT_CAMERA, 0, -10_000, 400).pitch).toBe(MIN_PITCH)
    // 拖一整个画面高转一圈（照 three.js 的轨道镜头）。
    expect(orbit(DEFAULT_CAMERA, 400, 0, 400).yaw).toBeCloseTo(DEFAULT_CAMERA.yaw - 2 * Math.PI)
  })

  it('滚轮缩放：往下滚拉远、往上滚拉近；距离有上下限；别的不动', () => {
    expect(dolly(DEFAULT_CAMERA, 300).distance).toBeGreaterThan(DEFAULT_CAMERA.distance)
    expect(dolly(DEFAULT_CAMERA, -300).distance).toBeLessThan(DEFAULT_CAMERA.distance)
    expect(dolly(DEFAULT_CAMERA, 1e6).distance).toBe(MAX_DISTANCE)
    expect(dolly(DEFAULT_CAMERA, -1e6).distance).toBe(MIN_DISTANCE)
    expect(dolly(DEFAULT_CAMERA, 300)).toMatchObject({
      yaw: DEFAULT_CAMERA.yaw,
      pitch: DEFAULT_CAMERA.pitch,
      target: DEFAULT_CAMERA.target,
    })
  })

  it('右键拖动换成 2D 里的拖动：地形跟着手走（按镜头朝向换算），返回横向（时间）与竖直（价格）各拖了多少像素', () => {
    // 正前方看（偏航 0）：往右拖，时间跟着往右；往下拖，地形往镜头这边来，也就是 2D 里往下拖。
    const front = { ...DEFAULT_CAMERA, yaw: 0 }
    const right = groundDrag(front, 50, 0, 800, 600)
    expect(right.time).toBeGreaterThan(0)
    expect(right.price).toBeCloseTo(0)
    const down = groundDrag(front, 0, 50, 800, 600)
    expect(down.time).toBeCloseTo(0)
    expect(down.price).toBeGreaterThan(0)
    // 从右边看（偏航 90°）：屏幕往右是价格往高处，往右拖地形往高价那边走，就是 2D 里往上拖。
    const side = groundDrag({ ...DEFAULT_CAMERA, yaw: Math.PI / 2 }, 50, 0, 800, 600)
    expect(side.time).toBeCloseTo(0)
    expect(side.price).toBeLessThan(0)
    // 拉远时同样的手势挪得更多。
    expect(groundDrag({ ...front, distance: front.distance * 2 }, 50, 0, 800, 600).time).toBeCloseTo(right.time * 2)
  })
})
