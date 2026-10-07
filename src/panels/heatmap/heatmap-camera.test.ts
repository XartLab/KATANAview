import { describe, expect, it } from 'vitest'
import { DEFAULT_CAMERA, MAX_DISTANCE, MAX_PITCH, MIN_DISTANCE, MIN_PITCH, dolly, groundDrag, orbit } from './heatmap-camera'

describe('热力图 3D 的镜头', () => {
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
    expect(dolly(DEFAULT_CAMERA, 300)).toMatchObject({ yaw: DEFAULT_CAMERA.yaw, pitch: DEFAULT_CAMERA.pitch, target: DEFAULT_CAMERA.target })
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
