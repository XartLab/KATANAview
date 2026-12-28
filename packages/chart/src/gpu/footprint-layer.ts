// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'
import {
  Discard,
  Fn,
  abs,
  attribute,
  float,
  floor,
  max,
  min,
  positionGeometry,
  select,
  texture,
  uniform,
  varying,
  vec2,
  vec4,
} from 'three/tsl'
import { GpuStage, type StageLayer } from './stage'

// 足迹的 GPU 层（图表包决策记录 0016，#1944）：格子底色、描边、竖条 = 实例化矩形；数字 = 字形图集 + 实例化四边形。
// 跟热力层同一套渲染器（GpuStage：WebGPURenderer，forceWebGL），但开在主线程里（图表本身在主线程，见图表包决策记录 0016）：
// 画完一次拷进主层，所以 z 序与 Canvas2D 的足迹一样。缩放与平移只改 uniform，不碰实例数据。
// 本文件只管 GPU 资源：实例是什么意思由 render/footprint-instances.ts 定（两边在下面的「实例布局」上对齐）。
//
// 实例布局（每个实例 16 个 float，四个 vec4）：
// 格子  c0 = (柱序号, 上沿价, 下沿价, 种类)，c1 = (起点, 长度基准, 比例, 方向)，c2 = 颜色 rgba，c3.x = 这根柱的参考价（见下）。
//   种类：0 实心，1 描边（只留 line 宽的框）。价格是相对 base 的偏移（避免 float32 丢精度）。
//   起点：0 柱左边，1 柱左边 + round(宽/2)，2 柱左边 + floor(宽/2)。
//   长度基准：0 宽，1 round(宽/2)，2 宽 - round(宽/2)，3 floor(宽/2)，4 宽 - floor(宽/2)，5 两道线宽。长度 = round(基准 × 比例)。
//   方向：+1 向右，-1 向左（从起点往左）。
// 数字  g0 = (柱序号, 上沿价, 下沿价, 字形序号)，g1 = (锚点, 间距倍数, 水平偏移 em, 加粗)，g2 = 颜色 rgba，g3.x = 参考价。
// 参考价：y 的取整照 Canvas2D 的画法——一根柱先取整出参考价那一行的位置 origin，每个价位再按「(参考价 - 价) × 每价格单位设备像素」取整后加上去；
// 这样每根柱里行与行的边界落在跟 Canvas2D 同样的像素上。
//   锚点：0 柱中线，1 柱右边往里缩 inset。水平位置 = 锚点 + 间距倍数 × gap + 偏移 × 字号。
export const INSTANCE_FLOATS = 16

export type FootprintView = {
  /** 画布大小（设备像素）与像素比。 */
  width: number
  height: number
  dpr: number
  /** 第 0 个实例柱的中心 x、柱间距（CSS 像素）、柱宽（设备像素，同 Canvas2D 的 max(1, round((间距 - 缝) × dpr))）。 */
  x0: number
  spacing: number
  barWidth: number
  /** base 价在画面上的 y（CSS 像素）与每个价格单位多少 CSS 像素（向下为正）。 */
  y0: number
  dy: number
  /** 每个价格单位多少设备像素（向下为正，倒置的轴是负的）。 */
  scale: number
  /** 线宽（设备像素）；数字：字号档的行号、字号（设备像素）、数字间距、右对齐的内缩。 */
  line: number
  glyphRow: number
  glyphSize: number
  glyphGap: number
  glyphInset: number
}

/** 字形图集：每个字号一行、每个字形一格；加粗的在下半张。cellWidth / cellHeight / pad 都是设备像素。 */
export type AtlasSource = {
  canvas: HTMLCanvasElement | OffscreenCanvas
  cellWidth: number
  cellHeight: number
  pad: number
  /** 图集总行数（常规加粗各一半）。 */
  rows: number
}

const unitQuad = () => {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setAttribute(
    'position',
    new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3),
  )
  geometry.setIndex([0, 1, 2, 2, 1, 3])
  return geometry
}

/** 一组实例的缓冲：只长不缩，长的时候保留已有内容。 */
class Instances {
  readonly geometry = unitQuad()
  array = new Float32Array(INSTANCE_FLOATS * 256)
  private buffer: THREE.InstancedInterleavedBuffer
  private readonly names: readonly [string, string, string, string]
  private needsFullUpload = true

  constructor(names: readonly [string, string, string, string]) {
    this.names = names
    this.buffer = this.attach()
    this.geometry.instanceCount = 0
  }

  private attach() {
    const buffer = new THREE.InstancedInterleavedBuffer(this.array, INSTANCE_FLOATS)
    buffer.setUsage(THREE.DynamicDrawUsage)
    this.names.forEach((name, at) =>
      this.geometry.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, at * 4)),
    )
    return buffer
  }

  /** 至少放得下 count 个实例；不够就换一块大的、拷过去旧内容。 */
  reserve(count: number): Float32Array {
    if (count * INSTANCE_FLOATS > this.array.length) {
      const grown = Math.max(count, Math.ceil((this.array.length / INSTANCE_FLOATS) * 1.5))
      const next = new Float32Array(grown * INSTANCE_FLOATS)
      next.set(this.array)
      this.array = next
      this.buffer = this.attach()
      this.needsFullUpload = true
    }
    return this.array
  }

  /** 从第 from 个实例起的内容变了，共 count 个在用。 */
  commit(count: number, from: number) {
    this.geometry.instanceCount = count
    if (count <= 0) {
      this.buffer.clearUpdateRanges()
      return
    }
    if (this.needsFullUpload) {
      this.buffer.clearUpdateRanges()
      this.buffer.addUpdateRange(0, count * INSTANCE_FLOATS)
      this.buffer.needsUpdate = true
      this.needsFullUpload = false
      return
    }
    if (count > from) {
      this.buffer.clearUpdateRanges()
      this.buffer.addUpdateRange(from * INSTANCE_FLOATS, (count - from) * INSTANCE_FLOATS)
      this.buffer.needsUpdate = true
    }
  }

  dispose() {
    this.geometry.dispose()
  }
}

export class FootprintLayer implements StageLayer {
  private readonly cells = new Instances(['c0', 'c1', 'c2', 'c3'])
  private readonly glyphs = new Instances(['g0', 'g1', 'g2', 'g3'])
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.Camera()
  private readonly u = {
    view: uniform(new THREE.Vector2(1, 1)),
    dpr: uniform(1),
    x0: uniform(0),
    spacing: uniform(0),
    barWidth: uniform(1),
    y0: uniform(0),
    dy: uniform(0),
    scale: uniform(0),
    line: uniform(1),
    glyphRow: uniform(0),
    glyphSize: uniform(0),
    glyphGap: uniform(0),
    glyphInset: uniform(0),
    cell: uniform(new THREE.Vector2(1, 1)),
    pad: uniform(0),
    atlas: uniform(new THREE.Vector2(1, 1)),
    halfRows: uniform(1),
  }
  private placeholderAtlas: THREE.DataTexture | null = new THREE.DataTexture(new Uint8Array(4), 1, 1)
  private readonly sampler = texture(this.placeholderAtlas!)
  private atlasTexture: THREE.Texture | null = null
  private readonly glyphMesh: THREE.Mesh

  constructor() {
    const cellMesh = this.buildCells()
    const glyphMesh = this.buildGlyphs()
    this.glyphMesh = glyphMesh
    cellMesh.renderOrder = 0
    glyphMesh.renderOrder = 1
    for (const mesh of [cellMesh, glyphMesh]) {
      mesh.frustumCulled = false
      this.scene.add(mesh)
    }
  }

  /** 控制数字实例网格显隐：缩小时关字无需重建格子缓冲。 */
  setTextVisible(visible: boolean) {
    this.glyphMesh.visible = visible
  }

  /** 一行的左边、上边与高：所有「像素取整」都在这里，跟 render/footprint.ts 的 left 与 span 一样。 */
  private row(
    bar: THREE.Node<'float'>,
    top: THREE.Node<'float'>,
    bottom: THREE.Node<'float'>,
    reference: THREE.Node<'float'>,
  ) {
    const { u } = this
    const snap = (value: THREE.Node<'float'>) => floor(value.add(0.5))
    const left = snap(u.x0.add(bar.mul(u.spacing)).mul(u.dpr)).sub(floor(u.barWidth.mul(0.5)))
    const origin = snap(u.y0.add(reference.mul(u.dy)).mul(u.dpr))
    const a = origin.add(snap(reference.sub(top).mul(u.scale)))
    const b = origin.add(snap(reference.sub(bottom).mul(u.scale)))
    const gap = select(abs(b.sub(a)).greaterThan(u.dpr.mul(4)), snap(u.dpr), float(0))
    return { snap, left, rowTop: min(a, b), rowHeight: max(float(1), abs(b.sub(a)).sub(gap)) }
  }

  private clip(pixels: THREE.Node<'vec2'>) {
    const view = this.u.view
    return vec4(pixels.x.div(view.x).mul(2).sub(1), float(1).sub(pixels.y.div(view.y).mul(2)), 0, 1)
  }

  private material() {
    return new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      // 画布 y 向下，翻过来的四边形绕向相反，别被背面剔除吃掉。
      side: THREE.DoubleSide,
    })
  }

  private buildCells() {
    const { u } = this
    const c0 = attribute<'vec4'>('c0', 'vec4')
    const c1 = attribute<'vec4'>('c1', 'vec4')
    const c2 = attribute<'vec4'>('c2', 'vec4')
    const c3 = attribute<'vec4'>('c3', 'vec4')
    const { snap, left, rowTop, rowHeight } = this.row(c0.x, c0.y, c0.z, c3.x)
    const width = u.barWidth
    const halfRound = snap(width.mul(0.5))
    const halfFloor = floor(width.mul(0.5))
    const start = select(c1.x.lessThan(0.5), float(0), select(c1.x.lessThan(1.5), halfRound, halfFloor))
    const base = select(
      c1.y.lessThan(0.5),
      width,
      select(
        c1.y.lessThan(1.5),
        halfRound,
        select(
          c1.y.lessThan(2.5),
          width.sub(halfRound),
          select(c1.y.lessThan(3.5), halfFloor, select(c1.y.lessThan(4.5), width.sub(halfFloor), u.line.mul(2))),
        ),
      ),
    )
    const length = max(float(0), snap(base.mul(c1.z)))
    const x = select(c1.w.greaterThan(0), left.add(start), left.add(start).sub(length))
    const size = vec2(length, rowHeight)
    const quad = positionGeometry.xy
    const material = this.material()
    material.vertexNode = this.clip(vec2(x, rowTop).add(quad.mul(size)))
    const local = varying(quad.mul(size))
    const extent = varying(size)
    const kind = varying(c0.w)
    const tint = varying(c2)
    const shaded = Fn(() => {
      const inside = local.x
        .greaterThanEqual(u.line)
        .and(local.x.lessThan(extent.x.sub(u.line)))
        .and(local.y.greaterThanEqual(u.line))
        .and(local.y.lessThan(extent.y.sub(u.line)))
      Discard(kind.greaterThan(0.5).and(inside))
      return tint
    })()
    material.colorNode = shaded.rgb
    material.opacityNode = shaded.a
    return new THREE.Mesh(this.cells.geometry, material)
  }

  private buildGlyphs() {
    const { u } = this
    const g0 = attribute<'vec4'>('g0', 'vec4')
    const g1 = attribute<'vec4'>('g1', 'vec4')
    const g2 = attribute<'vec4'>('g2', 'vec4')
    const g3 = attribute<'vec4'>('g3', 'vec4')
    const { snap, left, rowTop, rowHeight } = this.row(g0.x, g0.y, g0.z, g3.x)
    const centerY = rowTop.add(rowHeight.mul(0.5))
    const anchor = select(g1.x.lessThan(0.5), u.barWidth.mul(0.5), u.barWidth.sub(u.glyphInset))
    const textX = left.add(anchor).add(g1.y.mul(u.glyphGap)).add(g1.z.mul(u.glyphSize))
    const origin = vec2(snap(textX).sub(u.pad), snap(centerY.sub(u.cell.y.mul(0.5))))
    const quad = positionGeometry.xy
    const material = this.material()
    material.vertexNode = this.clip(origin.add(quad.mul(u.cell)))
    const row = u.glyphRow.add(g1.w.mul(u.halfRows)).add(quad.y)
    const uv = varying(vec2(g0.w.add(quad.x).mul(u.cell.x), row.mul(u.cell.y)).div(u.atlas))
    const tint = varying(g2)
    material.colorNode = tint.rgb
    material.opacityNode = tint.a.mul(this.sampler.sample(uv).a)
    return new THREE.Mesh(this.glyphs.geometry, material)
  }

  setAtlas(source: AtlasSource) {
    this.atlasTexture?.dispose()
    const map = new THREE.CanvasTexture(source.canvas as HTMLCanvasElement)
    map.minFilter = THREE.NearestFilter
    map.magFilter = THREE.NearestFilter
    map.generateMipmaps = false
    map.flipY = false
    map.premultiplyAlpha = false
    this.atlasTexture = map
    this.sampler.value = map
    if (this.placeholderAtlas) {
      this.placeholderAtlas.dispose()
      this.placeholderAtlas = null
    }
    this.u.cell.value.set(source.cellWidth, source.cellHeight)
    this.u.pad.value = source.pad
    this.u.atlas.value.set(source.canvas.width, source.canvas.height)
    this.u.halfRows.value = source.rows / 2
  }

  /** 实例缓冲：先 reserve 够、直接往里写，再 commit（from 起的内容变了，共 count 个在用）。 */
  reserveCells = (count: number) => this.cells.reserve(count)
  reserveGlyphs = (count: number) => this.glyphs.reserve(count)
  commitCells = (count: number, from = 0) => this.cells.commit(count, from)
  commitGlyphs = (count: number, from = 0) => this.glyphs.commit(count, from)

  setView(view: FootprintView) {
    const { u } = this
    u.view.value.set(view.width, view.height)
    u.dpr.value = view.dpr
    u.x0.value = view.x0
    u.spacing.value = view.spacing
    u.barWidth.value = view.barWidth
    u.y0.value = view.y0
    u.dy.value = view.dy
    u.scale.value = view.scale
    u.line.value = view.line
    u.glyphRow.value = view.glyphRow
    u.glyphSize.value = view.glyphSize
    u.glyphGap.value = view.glyphGap
    u.glyphInset.value = view.glyphInset
  }

  render(renderer: THREE.WebGPURenderer): void {
    renderer.render(this.scene, this.camera)
  }

  dispose() {
    this.cells.dispose()
    this.glyphs.dispose()
    this.atlasTexture?.dispose()
    this.atlasTexture = null
    this.placeholderAtlas?.dispose()
    this.placeholderAtlas = null
  }
}

/** 主线程里的足迹 GPU：一个舞台（渲染器）加一层。画一次拷进 target 的 origin（设备像素）处。 */
export class FootprintGpu {
  readonly layer = new FootprintLayer()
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

  draw(target: CanvasRenderingContext2D, view: FootprintView, origin: { x: number; y: number }): boolean {
    this.layer.setView(view)
    return this.stage.draw(this.layer, target, view.width / view.dpr, view.height / view.dpr, view.dpr, origin)
  }

  dispose() {
    this.layer.dispose()
    this.stage.dispose()
  }
}
