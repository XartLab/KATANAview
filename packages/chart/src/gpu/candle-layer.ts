// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'
import {
  attribute,
  float,
  floor,
  max,
  min,
  mod,
  positionGeometry,
  select,
  uniform,
  varying,
  vec2,
  vec4,
} from 'three/tsl'
import { GpuStage, type StageLayer } from './stage'

// K 线的 GPU 层（图表包决策记录 0017，#1966）：照足迹的做法（0016）：主线程里的 three.js 层，一个实例 = 一根 K 线，
// 实例里放数据空间的开高低收（相对 base 的价差），缩放与平移只改 uniform。几何的取整照 render/candle-geometry.ts 与 candles-lod.ts。
//
// 实例（8 个 float，两个 vec4）：a = (柱序号, 开, 高, 低)，b = (收, 涨色标记 0/1, 0, 0)；价格是相对 base 的偏移。
// 一个实例 = 三个四边形（part 0 实体，1 上影线，2 下影线），一次绘制。
export const CANDLE_FLOATS = 8

type Color = [number, number, number, number]

export type CandleView = {
  /** 画布大小（设备像素）与像素比。 */
  width: number
  height: number
  dpr: number
  /** 第 0 个实例柱的中心 x、柱间距（CSS 像素）。 */
  x0: number
  spacing: number
  /** base 价的 y（CSS 像素）与每个价格单位多少 CSS 像素。 */
  y0: number
  dy: number
  /** 实体宽、影线宽（设备像素）；画法档：0 完整，1 只画影线，2 按像素列合并。 */
  bodyWidth: number
  wick: number
  mode: 0 | 1 | 2
  /** 影线伸进实体的深度（设备像素）。 */
  overlap: number
  up: Color
  down: Color
  upWick: Color
  downWick: Color
}

export class CandleLayer implements StageLayer {
  readonly geometry = new THREE.InstancedBufferGeometry()
  array = new Float32Array(CANDLE_FLOATS * 1024)
  private buffer: THREE.InstancedInterleavedBuffer
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.Camera()
  private readonly u = {
    view: uniform(new THREE.Vector2(1, 1)),
    dpr: uniform(1),
    x0: uniform(0),
    spacing: uniform(0),
    y0: uniform(0),
    dy: uniform(0),
    bodyWidth: uniform(1),
    wick: uniform(1),
    mode: uniform(0),
    overlap: uniform(1),
    up: uniform(new THREE.Vector4()),
    down: uniform(new THREE.Vector4()),
    upWick: uniform(new THREE.Vector4()),
    downWick: uniform(new THREE.Vector4()),
  }

  constructor() {
    const quad = [0, 0, 1, 0, 0, 1, 1, 1]
    const position: number[] = []
    const part: number[] = []
    const index: number[] = []
    for (let p = 0; p < 3; p++) {
      for (let v = 0; v < 4; v++) {
        position.push(quad[v * 2], quad[v * 2 + 1], 0)
        part.push(p)
      }
      const o = p * 4
      index.push(o, o + 1, o + 2, o + 2, o + 1, o + 3)
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(position), 3))
    this.geometry.setAttribute('part', new THREE.BufferAttribute(new Float32Array(part), 1))
    this.geometry.setIndex(index)
    this.geometry.instanceCount = 0
    this.buffer = this.attach()
    const mesh = this.build()
    mesh.frustumCulled = false
    this.scene.add(mesh)
  }

  private attach() {
    const buffer = new THREE.InstancedInterleavedBuffer(this.array, CANDLE_FLOATS)
    buffer.setUsage(THREE.DynamicDrawUsage)
    this.geometry.setAttribute('a', new THREE.InterleavedBufferAttribute(buffer, 4, 0))
    this.geometry.setAttribute('b', new THREE.InterleavedBufferAttribute(buffer, 4, 4))
    return buffer
  }

  /** 至少放得下 count 个实例；不够换一块大的、拷过去旧内容。 */
  reserve(count: number): Float32Array {
    if (count * CANDLE_FLOATS > this.array.length) {
      const grown = Math.max(count, Math.ceil((this.array.length / CANDLE_FLOATS) * 1.5))
      const next = new Float32Array(grown * CANDLE_FLOATS)
      next.set(this.array)
      this.array = next
      this.buffer = this.attach()
    }
    return this.array
  }

  commit(count: number, from = 0) {
    this.buffer.clearUpdateRanges()
    this.buffer.addUpdateRange(from * CANDLE_FLOATS, Math.max(0, count - from) * CANDLE_FLOATS)
    this.buffer.needsUpdate = true
    this.geometry.instanceCount = count
  }

  private build() {
    const { u } = this
    const a = attribute<'vec4'>('a', 'vec4')
    const b = attribute<'vec4'>('b', 'vec4')
    const part = attribute<'float'>('part', 'float')
    const snap = (value: THREE.Node<'float'>) => floor(value.add(0.5))
    const y = (offset: THREE.Node<'float'>) => u.y0.add(offset.mul(u.dy)).mul(u.dpr)
    const column = snap(u.x0.add(a.x.mul(u.spacing)).mul(u.dpr))
    const center = select(mod(u.wick, 2).greaterThan(0.5), column.add(0.5), column)
    const yOpen = y(a.y)
    const yClose = y(b.x)
    const yHigh = y(a.z)
    const yLow = y(a.w)
    const top = min(yOpen, yClose)
    const bottom = max(yOpen, yClose)
    const peak = min(yHigh, yLow)
    const trough = max(yHigh, yLow)
    const full = u.mode.lessThan(0.5)
    const bodyH = max(u.dpr, bottom.sub(top))
    const bodyBox = vec4(center.sub(u.bodyWidth.mul(0.5)), top, u.bodyWidth, select(full, bodyH, float(0)))
    // 完整档：影线是实体上下两段；其余档：高低整条，只在 part 1 画，part 2 没有高。
    const wickX = select(u.mode.greaterThan(1.5), floor(column.div(u.wick)).mul(u.wick), center.sub(u.wick.mul(0.5)))
    const upperFrom = snap(peak)
    const upperTo = select(full, snap(top.add(u.overlap)), max(snap(trough), upperFrom.add(1)))
    const lowerFrom = snap(bottom.sub(u.overlap))
    const lowerTo = snap(trough)
    const upperBox = vec4(wickX, upperFrom, u.wick, max(float(0), upperTo.sub(upperFrom)))
    const lowerBox = vec4(wickX, lowerFrom, u.wick, select(full, max(float(0), lowerTo.sub(lowerFrom)), float(0)))
    const box = select(part.lessThan(0.5), bodyBox, select(part.lessThan(1.5), upperBox, lowerBox))
    const quad = positionGeometry.xy
    const pixels = vec2(box.x, box.y).add(quad.mul(vec2(box.z, box.w)))
    const material = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    material.vertexNode = vec4(pixels.x.div(u.view.x).mul(2).sub(1), float(1).sub(pixels.y.div(u.view.y).mul(2)), 0, 1)
    const isUp = b.y.greaterThan(0.5)
    const body = select(isUp, u.up, u.down)
    const wick = select(isUp, u.upWick, u.downWick)
    const tint = varying(select(part.lessThan(0.5), body, wick))
    material.colorNode = tint.rgb
    material.opacityNode = tint.a
    return new THREE.Mesh(this.geometry, material)
  }

  setView(view: CandleView) {
    const { u } = this
    u.view.value.set(view.width, view.height)
    u.dpr.value = view.dpr
    u.x0.value = view.x0
    u.spacing.value = view.spacing
    u.y0.value = view.y0
    u.dy.value = view.dy
    u.bodyWidth.value = view.bodyWidth
    u.wick.value = view.wick
    u.mode.value = view.mode
    u.overlap.value = view.overlap
    u.up.value.set(...view.up)
    u.down.value.set(...view.down)
    u.upWick.value.set(...view.upWick)
    u.downWick.value.set(...view.downWick)
  }

  render(renderer: THREE.WebGPURenderer): void {
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.geometry.dispose()
  }
}

/** 主线程里的 K 线 GPU：一个舞台加一层。 */
export class CandleGpu {
  readonly layer = new CandleLayer()
  private readonly stage: GpuStage
  lost = false

  constructor(onReady: () => void, onError: (error: unknown) => void) {
    this.stage = new GpuStage(onReady, onError, true)
    this.stage.onContextLost(() => {
      this.lost = true
    })
  }

  get backend() {
    return this.stage.backend
  }

  draw(target: CanvasRenderingContext2D, view: CandleView, origin: { x: number; y: number }): boolean {
    this.layer.setView(view)
    return this.stage.draw(this.layer, target, view.width / view.dpr, view.height / view.dpr, view.dpr, origin)
  }

  dispose() {
    this.layer.dispose()
    this.stage.dispose()
  }
}
