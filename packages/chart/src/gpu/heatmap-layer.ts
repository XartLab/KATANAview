import * as THREE from 'three/webgpu'
import { Discard, Fn, abs, atan, attribute, clamp, dot, float, max, mix, mod, positionGeometry, pow, select, smoothstep, sqrt, texture, uniform, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { HEAT_LUT_SIZE } from '../model/heat-color'
import { HEAT_ROWS, HEAT_TILE_COLUMNS, HEAT_UNWRITTEN, type HeatGrid, type HeatTile } from '../model/heat-grid'
import type { StageLayer } from './stage'
import { TERRAIN_HEIGHT, lineTerrainGeometry, liftAt, placeCamera, showLevels, terrainLayers, terrainMaterial, terrainView, tileTerrainGeometry, type HeatCamera, type TerrainExtend, type TerrainSurface } from './heatmap-terrain'

// 盘口热力图的 GPU 层（ATAS Heatmap 的 2D 模式）：挂单热力、线与网格、成交气泡，由 GPU 舞台画完拷进面板自己的画布。
// 画面照 ATAS Web（2026-10-07 在用户的 Chrome 里对照 ES 量的，见 #32 的对照记录）。
// - 热力：一块瓦片一张 R32F 纹理（128 列 × 256 档的挂单量），着色器按上下截断把量换成色板位置、查颜色表；
//   低于下限的画底色；没写过的列整列透明，露出下面那层（细的实时盖在粗的历史上，实时没有的时段看历史）。
//   一个像素盖住好几列时（缩小时间），在这个像素盖住的列里取最大量（最多看 4 列），细的挂单墙缩小了也不丢。
//   每档够高时档与档之间一道 1 像素的浅缝（ATAS 是比格子亮一点点的细线）。
//   瓦片改了才重传（WebGPURenderer 的 DataTexture 只能整张重传，一块 128KB）。
// - 「现在」右边：最新那一列往右延伸到画面右边，最后四成渐隐（照 ATAS Web）。
// - 线与网格（买一卖一阶梯、虚线延伸、时间网格）：一批实例化的矩形，宿主按设备像素对齐好再给；画在热力上、气泡下
//   （ATAS 的气泡盖住线）。
// - 气泡：实例化的方块，片元里画成哑光的球，明暗照 ATAS X 桌面版（见 BUBBLE_EDGE）；没有描边；
//   Pie 填色的卖出扇形以正上方为中心左右对称展开（ATAS Web）。
// - 3D 模式（场景里给了镜头）：同一份瓦片与颜色画成地形（见 heatmap-terrain.ts）；气泡是朝向镜头的方块、着色跟 2D 同一份，
//   浮在它那一列那一档的地形上（球心高出一个半径），半径的单位跟地面一样是 2D 画面的像素；「现在」是一块往上渐隐的竖直平面；
//   线、网格暂不画。
// 坐标一律是画面里的 CSS 像素（原点左下），每帧在 CPU 上把时间、档位换成像素再交给 GPU：瓦片只有几块、气泡几千个，
// 换算很便宜，也免得大时间戳在 GPU 的 32 位浮点里失真。

/** 线与网格里的一块：矩形，CSS 像素，原点左下。宿主按设备像素对齐好（层不取整）。 */
export type HeatRect = {
  x: number
  y: number
  width: number
  height: number
  color: string
  /** 不透明度，0–1。 */
  alpha: number
  /** 虚线：沿横向画 on 像素、空 off 像素；不给是实线。 */
  dash?: readonly [number, number]
}

export type HeatBubble = {
  time: number
  level: number
  /** 半径，画面的 CSS 像素。3D 里是地面上的长度（地面就是 2D 的画面），远小近大；想让它在哪个镜头下看着多大，宿主自己换算。 */
  radius: number
  /** 卖出占比（0–1）：Pie 填色时红色扇形的大小；Dominant 填色时取 0 或 1。 */
  sell: number
}

export type HeatmapScene = {
  /** 画面大小（CSS 像素），跟舞台给这一层的视口一样大（舞台按像素比铺满）。 */
  width: number
  height: number
  /** 左右边缘的时间（毫秒）。 */
  left: number
  right: number
  /** 下上边缘的档位；第 L 档占 [L − 0.5, L + 0.5)。 */
  bottom: number
  top: number
  /** 颜色的下限、上限（挂单量）。 */
  lower: number
  upper: number
  /** 按顺序画，后面的盖在前面上面（粗的历史在下、细的实时在上）。 */
  grids: readonly HeatGrid[]
  /** 把这一列从 from（毫秒）往右延伸到画面右边，渐隐。null 不画。 */
  extend: TerrainExtend | null
  /** 线与网格，按顺序画（后面的盖在前面上面）。 */
  rects: readonly HeatRect[]
  bubbles: readonly HeatBubble[]
  background: string
  buy: string
  sell: string
  /** 3D 模式的镜头；没有（不给或 null）就是 2D。 */
  camera?: HeatCamera | null
  /** 3D 才画：「现在」那一刻的竖直平面。2D 的「现在」线宿主在文字层画。 */
  now?: { time: number; color: string } | null
}

/** 一层最多画几个气泡（多了取最大的）。 */
export const MAX_BUBBLES = 4096
/** 线与网格最多几块（多了丢后面的）。 */
export const MAX_RECTS = 8192

/**
 * 「现在」那块平面：高是地形的最大高度，底下的不透明度，往上线性淡到 0。颜色跟 2D 的「现在」线一样（宿主给）。
 * ATAS 没有公开的数；0.15 是 2026-10-08 在模拟行情里看的：看得出来、不抢墙的颜色（0.3 时像一块灰板）。
 */
const NOW_ALPHA = 0.15

/**
 * 档与档之间那道浅缝提亮多少：在 sRGB 里加 5/255（ATAS Web 量的是暗格子 +4、蓝格子 +3–7）。着色器在线性空间里算，
 * 直接往白色混一点在暗处会亮得多（4% 就是 +40），所以先换到 sRGB（近似 γ 2.2）加完再换回来。
 */
const SEAM_LIGHTEN = 5 / 255

/**
 * 气泡的明暗照 ATAS X 桌面版（2026-10-08 从 atas.net 的热力图截图逐像素量的）：哑光的球、光从正面来，
 * 边缘暗到中间色的约七成（sRGB），中间略偏下一块又宽又柔的亮区，没有尖的高光、没有描边、不透明。
 * 量到的：离中心九成半径处是中间色的约 0.7（sRGB），中心那块比中间色亮约 1.4 倍、半径约四成。
 * EDGE：球边上的亮度（线性空间，正中是 1）；GLOW_*：亮区的中心（以半径为 1）、全亮的内半径与外半径、提亮倍数、往白里混多少。
 */
const BUBBLE_EDGE = 0.15
const BUBBLE_GLOW_Y = -0.1
const BUBBLE_GLOW_INNER = 0.1
const BUBBLE_GLOW_RADIUS = 0.5
const BUBBLE_GLOW_GAIN = 0.55
const BUBBLE_GLOW_WHITE = 0.12

type TileMesh = { mesh: THREE.Mesh; texture: THREE.DataTexture; version: number; terrain?: THREE.Mesh }
type BubbleMesh = { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; center: THREE.InstancedBufferAttribute; radius: THREE.InstancedBufferAttribute; sell: THREE.InstancedBufferAttribute }

const unitPlane = () => new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0)

export class HeatmapLayer implements StageLayer {
  /** 底色先画（2D、3D 都用正交镜头铺满），再画 2D 的场景或 3D 的地形。 */
  private readonly backdrop = new THREE.Scene()
  private readonly scene = new THREE.Scene()
  private readonly camera = new THREE.OrthographicCamera(0, 1, 1, 0, -1, 1)
  private readonly terrain = new THREE.Scene()
  private readonly perspective = new THREE.PerspectiveCamera()
  private readonly tileTerrain = tileTerrainGeometry()
  private readonly lineTerrain = lineTerrainGeometry()
  private readonly terrainHeight = uniform(0)
  /** 丢掉的瓦片留下的地形网格（共用顶点、自己的 drawRange），新瓦片先用它们。 */
  private readonly spareViews: THREE.BufferGeometry[] = []
  private mode3d = false
  private readonly plane = unitPlane()
  private readonly background: THREE.Mesh
  private readonly backgroundColor = uniform(new THREE.Color(0x000000))
  private readonly lut: THREE.DataTexture
  private readonly lower = uniform(0)
  private readonly upper = uniform(1)
  /** 每档多少像素：档够高时在档与档之间留一道暗缝（照 ATAS Web）。 */
  private readonly rowPixels = uniform(40)
  private readonly tiles = new Map<HeatGrid, Map<HeatTile, TileMesh>>()
  /** 每层格子一个：一个像素盖住几列。 */
  private readonly columnsPerPixel = new Map<HeatGrid, THREE.UniformNode<'float', number>>()
  /** 每层格子一个（3D）的地面范围：地面的宽、高，与这层画到哪为止（上面一层有数据的地方让给上面那层）。 */
  private readonly extents = new Map<HeatGrid, THREE.UniformNode<'vec3', THREE.Vector3>>()
  /** 最新一列往右延伸：一列最多落在两块价位瓦片里，所以两个。 */
  private readonly extends: { mesh: THREE.Mesh; terrain: THREE.Mesh; map: ReturnType<typeof texture>; column: THREE.UniformNode<'float', number> }[]
  /** 「现在」往右延伸那段（3D）的地面范围：画到画面右边为止。 */
  private readonly extendExtent = uniform(new THREE.Vector3())
  private readonly empty: THREE.DataTexture
  private readonly rects: { mesh: THREE.Mesh; geometry: THREE.InstancedBufferGeometry; box: THREE.InstancedBufferAttribute; color: THREE.InstancedBufferAttribute; dash: THREE.InstancedBufferAttribute }
  /** 颜色字符串换成工作色彩空间的 RGB，同一个字符串只换一次（线的颜色就那几种）。 */
  private readonly colorCache = new Map<string, THREE.Color>()
  private readonly bubbles: BubbleMesh
  private readonly bubbles3d: BubbleMesh
  /** 3D 摆气泡时每帧复用：各个气泡的球心（x, y, z）、离镜头多远（平方）、从远到近的顺序。 */
  private readonly bubbleAt = new Float32Array(MAX_BUBBLES * 3)
  private readonly bubbleFar = new Float32Array(MAX_BUBBLES)
  private readonly bubbleOrder = new Uint32Array(MAX_BUBBLES)
  private readonly nowPlane: THREE.Mesh
  private readonly nowColor = uniform(new THREE.Color(0xffffff))
  private readonly buyColor = uniform(new THREE.Color(0x00ff00))
  private readonly sellColor = uniform(new THREE.Color(0xff0000))

  constructor() {
    this.lut = new THREE.DataTexture(new Uint8Array(HEAT_LUT_SIZE * 4), HEAT_LUT_SIZE, 1, THREE.RGBAFormat, THREE.UnsignedByteType)
    this.lut.colorSpace = THREE.SRGBColorSpace
    this.lut.magFilter = THREE.LinearFilter
    this.lut.minFilter = THREE.LinearFilter
    this.lut.generateMipmaps = false

    const backgroundMaterial = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false })
    backgroundMaterial.colorNode = this.backgroundColor
    this.background = new THREE.Mesh(this.plane, backgroundMaterial)
    this.background.renderOrder = 0
    this.backdrop.add(this.background)

    this.empty = heatTexture(new Float32Array(HEAT_TILE_COLUMNS * HEAT_ROWS).fill(HEAT_UNWRITTEN))
    this.extends = [0, 1].map(() => {
      // 2D 与 3D 的材质都从这一个节点取样（换纹理时一起换）。它自己的 uv 给个常数：默认按顶点的 uv 取，地形网格没有 uv，
      // 3D 编译时 three.js 会报「没有 uv 属性」（取样都另给了位置，这个默认值用不上）。
      const map = texture(this.empty, vec2(0))
      const column = uniform(0)
      const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false })
      material.colorNode = this.shade(map.sample(vec2(column.add(0.5).div(HEAT_TILE_COLUMNS), uv().y)).r)
      material.opacityNode = float(1).sub(smoothstep(0.6, 1, uv().x))
      const mesh = new THREE.Mesh(this.plane, material)
      mesh.renderOrder = 3
      mesh.visible = false
      mesh.frustumCulled = false
      this.scene.add(mesh)
      const terrain = new THREE.Mesh(terrainView(this.lineTerrain), this.makeTerrainMaterial((u, v) => map.sample(vec2(u, v)).level(float(0)).r, this.extendExtent, column.add(0.5).div(HEAT_TILE_COLUMNS)))
      terrain.visible = false
      terrain.frustumCulled = false
      this.terrain.add(terrain)
      return { mesh, terrain, map, column }
    })

    this.rects = this.buildRects()
    this.scene.add(this.rects.mesh)
    this.bubbles = this.buildBubbles(2)
    this.scene.add(this.bubbles.mesh)
    this.bubbles3d = this.buildBubbles(3)
    this.terrain.add(this.bubbles3d.mesh)

    const nowMaterial = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
    nowMaterial.colorNode = this.nowColor
    nowMaterial.opacityNode = float(NOW_ALPHA).mul(float(1).sub(uv().y))
    this.nowPlane = new THREE.Mesh(this.plane, nowMaterial)
    // 单位方块（x、y 在 0–1）竖起来：转 90° 后它的 x 朝 −z（纵深，档），y 朝上。
    this.nowPlane.rotation.y = Math.PI / 2
    this.nowPlane.frustumCulled = false
    this.nowPlane.visible = false
    this.terrain.add(this.nowPlane)
  }

  /** 换色板（HEAT_LUT_SIZE 档 RGBA，见 model/heat-color.ts 的 heatLut）。 */
  setPalette(lut: Uint8Array): void {
    ;(this.lut.image.data as Uint8Array).set(lut)
    this.lut.needsUpdate = true
  }

  update(scene: HeatmapScene): void {
    const { width, height, left, right, bottom, top } = scene
    const xOf = (time: number) => ((time - left) / (right - left)) * width
    const yOf = (level: number) => ((level - bottom) / (top - bottom)) * height
    this.camera.right = width
    this.camera.top = height
    this.camera.updateProjectionMatrix()
    this.background.scale.set(width, height, 1)
    this.backgroundColor.value.set(scene.background)
    this.lower.value = scene.lower
    this.upper.value = Math.max(scene.upper, scene.lower * 1.000001 + 1e-12)
    this.rowPixels.value = height / (top - bottom)
    this.mode3d = Boolean(scene.camera)
    if (scene.camera) placeCamera(this.perspective, scene.camera, width, height)
    this.terrainHeight.value = height * TERRAIN_HEIGHT

    const layers = terrainLayers(scene.grids)
    const wanted = new Set(scene.grids)
    for (const [grid, meshes] of this.tiles) {
      if (wanted.has(grid)) continue
      for (const item of meshes.values()) this.drop(item)
      this.tiles.delete(grid)
      this.columnsPerPixel.delete(grid)
      this.extents.delete(grid)
    }
    scene.grids.forEach((grid, order) => {
      let meshes = this.tiles.get(grid)
      if (!meshes) this.tiles.set(grid, meshes = new Map())
      let perPixel = this.columnsPerPixel.get(grid)
      if (!perPixel) this.columnsPerPixel.set(grid, perPixel = uniform(1))
      perPixel.value = (right - left) / width / grid.columnMs
      let extent = this.extents.get(grid)
      if (!extent) this.extents.set(grid, extent = uniform(new THREE.Vector3()))
      // 上面那层画的那段让给它（见 terrainLayers）。
      const above = layers[order + 1]
      extent.value.set(width, height, above ? Math.min(width, xOf(above.from)) : width)
      const alive = new Set<HeatTile>()
      for (const tile of grid.allTiles()) {
        alive.add(tile)
        const x0 = xOf(grid.timeOf(tile.index * HEAT_TILE_COLUMNS))
        const x1 = xOf(grid.timeOf((tile.index + 1) * HEAT_TILE_COLUMNS))
        const y0 = yOf(tile.base - 0.5)
        const y1 = yOf(tile.base + HEAT_ROWS - 0.5)
        let item = meshes.get(tile)
        if (x1 < 0 || x0 > width || y1 < 0 || y0 > height) {
          if (item) item.mesh.visible = false
          if (item?.terrain) item.terrain.visible = false
          continue
        }
        if (!item) meshes.set(tile, item = this.tileMesh(tile, perPixel))
        if (item.version !== tile.version) {
          item.texture.needsUpdate = true
          item.version = tile.version
        }
        item.mesh.visible = !this.mode3d
        item.mesh.renderOrder = 1 + order
        item.mesh.position.set(x0, y0, 0)
        item.mesh.scale.set(x1 - x0, y1 - y0, 1)
        if (this.mode3d) {
          if (!item.terrain) {
            const map = item.texture
            item.terrain = new THREE.Mesh(this.spareViews.pop() ?? terrainView(this.tileTerrain), this.makeTerrainMaterial((u, v) => texture(map, vec2(u, v)).level(float(0)).r, extent))
            item.terrain.frustumCulled = false
            this.terrain.add(item.terrain)
          }
          item.terrain.position.set(x0, 0, -y0)
          item.terrain.scale.set(x1 - x0, 1, y1 - y0)
          showLevels(item.terrain.geometry, Math.floor(bottom) - tile.base, Math.ceil(top) - tile.base)
        }
        if (item.terrain) item.terrain.visible = this.mode3d
      }
      for (const [tile, item] of meshes) {
        if (alive.has(tile)) continue
        this.drop(item)
        meshes.delete(tile)
      }
    })

    // 最新一列往右延伸到画面右边（它落在的每块价位瓦片各一段）。
    const extend = scene.extend
    const meshes = extend ? this.tiles.get(extend.grid) : undefined
    const from = extend ? Math.max(0, xOf(extend.from)) : width
    const sources = extend && meshes && from < width ? extend.grid.tilesAt(extend.column).filter((tile) => meshes.has(tile)) : []
    this.extends.forEach((slot, index) => {
      const tile = sources[index]
      if (!tile || !extend) {
        slot.map.value = this.empty
        slot.mesh.visible = false
        slot.terrain.visible = false
        return
      }
      const y0 = yOf(tile.base - 0.5)
      const y1 = yOf(tile.base + HEAT_ROWS - 0.5)
      slot.map.value = meshes!.get(tile)!.texture
      slot.column.value = extend.column - tile.index * HEAT_TILE_COLUMNS
      slot.mesh.visible = !this.mode3d
      slot.mesh.position.set(from, y0, 0)
      slot.mesh.scale.set(width - from, y1 - y0, 1)
      slot.terrain.visible = this.mode3d
      slot.terrain.position.set(from, 0, -y0)
      slot.terrain.scale.set(width - from, 1, y1 - y0)
      showLevels(slot.terrain.geometry, Math.floor(bottom) - tile.base, Math.ceil(top) - tile.base)
    })
    this.extendExtent.value.set(width, height, width)

    // 3D 里只画地形场景，线在 2D 场景里，交来了也不画（画家在 3D 本来就不交）。
    this.updateRects(scene.rects)
    this.buyColor.value.set(scene.buy)
    this.sellColor.value.set(scene.sell)
    const shown = scene.bubbles
    const list = shown.length > MAX_BUBBLES ? [...shown].sort((a, b) => b.radius - a.radius).slice(0, MAX_BUBBLES) : shown
    const surface: TerrainSurface = { layers, extend: scene.extend, lower: this.lower.value, upper: this.upper.value, height: this.terrainHeight.value }
    if (this.mode3d) {
      this.placeBubbles3d(scene, surface, list, xOf, yOf)
      this.placeNow(scene, xOf)
    } else {
      const { center } = this.bubbles
      fillBubbles(this.bubbles, list.length, (index) => {
        center.setXY(index, xOf(list[index].time), yOf(list[index].level))
        return list[index]
      })
    }
  }

  /**
   * 3D 的气泡：只画落在地面上的；球心在那一列那一档的地形之上一个半径（liftAt）。气泡半透明的边要跟后面的混，所以从远到近
   * 排好再画（跟地形照常比深度、不写深度）。每帧几千个，用复用的数组排，不新建对象。
   */
  private placeBubbles3d(scene: HeatmapScene, surface: TerrainSurface, list: readonly HeatBubble[], xOf: (time: number) => number, yOf: (level: number) => number): void {
    const { bubbleAt: at, bubbleFar: far, bubbleOrder: order } = this
    const eye = this.perspective.position
    let count = 0
    for (let index = 0; index < list.length; index += 1) {
      const bubble = list[index]
      const x = xOf(bubble.time)
      const z = -yOf(bubble.level)
      if (x < 0 || x > scene.width || z > 0 || z < -scene.height) continue
      const y = liftAt(surface, bubble.time, bubble.level) + bubble.radius
      at[index * 3] = x
      at[index * 3 + 1] = y
      at[index * 3 + 2] = z
      far[index] = (x - eye.x) ** 2 + (y - eye.y) ** 2 + (z - eye.z) ** 2
      order[count] = index
      count += 1
    }
    order.subarray(0, count).sort((a, b) => far[b] - far[a])
    const { center } = this.bubbles3d
    fillBubbles(this.bubbles3d, count, (slot) => {
      const index = order[slot]
      center.setXYZ(slot, at[index * 3], at[index * 3 + 1], at[index * 3 + 2])
      return list[index]
    })
  }

  /** 「现在」那块平面：竖在「现在」那一刻，纵深铺满地面、高到地形的最大高度。镜头在它右边时它比气泡近，后画。 */
  private placeNow(scene: HeatmapScene, xOf: (time: number) => number): void {
    const x = scene.now ? xOf(scene.now.time) : -1
    this.nowPlane.visible = scene.now != null && x >= 0 && x <= scene.width
    if (!scene.now || !this.nowPlane.visible) return
    this.nowColor.value.set(scene.now.color)
    this.nowPlane.position.set(x, 0, 0)
    this.nowPlane.scale.set(scene.height, this.terrainHeight.value, 1)
    this.nowPlane.renderOrder = this.perspective.position.x > x ? 5 : 3
  }

  render(renderer: THREE.WebGPURenderer): void {
    renderer.render(this.backdrop, this.camera)
    if (this.mode3d) renderer.render(this.terrain, this.perspective)
    else renderer.render(this.scene, this.camera)
  }

  dispose(): void {
    for (const meshes of this.tiles.values()) for (const item of meshes.values()) this.drop(item)
    this.tiles.clear()
    this.empty.dispose()
    for (const slot of this.extends) (slot.mesh.material as THREE.Material).dispose()
    ;(this.background.material as THREE.Material).dispose()
    // 地形网格都是共用顶点的那几份（瓦片的已经在 drop 里收进 spareViews）：整层不要了，一起 dispose，GPU 缓冲随之释放。
    for (const slot of this.extends) {
      ;(slot.terrain.material as THREE.Material).dispose()
      slot.terrain.geometry.dispose()
    }
    for (const view of this.spareViews.splice(0)) view.dispose()
    this.tileTerrain.dispose()
    this.lineTerrain.dispose()
    this.rects.geometry.dispose()
    ;(this.rects.mesh.material as THREE.Material).dispose()
    for (const bubbles of [this.bubbles, this.bubbles3d]) {
      bubbles.geometry.dispose()
      ;(bubbles.mesh.material as THREE.Material).dispose()
    }
    ;(this.nowPlane.material as THREE.Material).dispose()
    this.plane.dispose()
    this.lut.dispose()
  }

  /**
   * 挂单量 → 颜色：没写过的（负数）丢掉，露出下面那层；0 或低于下限的画底色；上下限之间线性映射到色板。
   * 档够高时档与档之间一道 1 像素的浅缝：底色与彩色格子都提亮一点点（见 SEAM_LIGHTEN）。
   */
  private shade(value: THREE.Node<'float'>) {
    const rowPixels = this.rowPixels
    return Fn(() => {
      Discard(value.lessThan(0))
      const inRow = uv().y.mul(HEAT_ROWS).fract().mul(rowPixels)
      const base = this.heatColor(value)
      const lighter = pow(pow(base, vec3(1 / 2.2)).add(SEAM_LIGHTEN), vec3(2.2))
      return select(rowPixels.greaterThanEqual(8).and(inRow.lessThan(1)), lighter, base)
    })()
  }

  /** 挂单量 → 颜色：0 或低于下限的是底色，上下限之间线性映射到色板。2D 与 3D 共用。 */
  private heatColor(value: THREE.Node<'float'>): THREE.Node<'vec3'> {
    const t = clamp(value.sub(this.lower).div(this.upper.sub(this.lower)), 0, 1)
    const color = texture(this.lut, vec2(t.mul((HEAT_LUT_SIZE - 1) / HEAT_LUT_SIZE).add(0.5 / HEAT_LUT_SIZE), 0.5)).rgb
    return select(value.lessThanEqual(0).or(value.lessThan(this.lower)), this.backgroundColor.rgb, color)
  }

  private tileMesh(tile: HeatTile, perPixel: THREE.UniformNode<'float', number>): TileMesh {
    const map = heatTexture(tile.data)
    const material = new THREE.MeshBasicNodeMaterial({ depthTest: false, depthWrite: false })
    // 这个像素横向盖住的那一段（以瓦片宽度为 1）里等距取 4 个点，取最大量。
    const footprint = perPixel.div(HEAT_TILE_COLUMNS)
    const at = (k: number) => texture(map, vec2(uv().x.add(footprint.mul((k - 1.5) / 4)), uv().y)).r
    material.colorNode = this.shade(max(max(at(0), at(1)), max(at(2), at(3))))
    const mesh = new THREE.Mesh(this.plane, material)
    mesh.frustumCulled = false
    this.scene.add(mesh)
    return { mesh, texture: map, version: tile.version }
  }

  private drop(item: TileMesh): void {
    this.scene.remove(item.mesh)
    ;(item.mesh.material as THREE.Material).dispose()
    if (item.terrain) {
      this.terrain.remove(item.terrain)
      ;(item.terrain.material as THREE.Material).dispose()
      // 不 dispose：顶点与三角形是共用的，dispose 会把它们的 GPU 缓冲一起删掉；这一份留着给下一块瓦片用。
      this.spareViews.push(item.terrain.geometry)
    }
    item.texture.dispose()
  }

  /** 3D 地形的材质：颜色跟 2D 同一套（不画档间浅缝，墙已经分开了档）。 */
  private makeTerrainMaterial(amount: (u: THREE.Node<'float'>, v: THREE.Node<'float'>) => THREE.Node<'float'>, extent: THREE.Node<'vec3'>, sampleU?: THREE.Node<'float'>): THREE.MeshBasicNodeMaterial {
    return terrainMaterial({ amount, sampleU, color: (value) => this.heatColor(value), lower: this.lower, upper: this.upper, height: this.terrainHeight, extent })
  }

  private buildRects() {
    const base = unitPlane()
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.index = base.index
    geometry.setAttribute('position', base.getAttribute('position'))
    const instanced = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX_RECTS * size), size).setUsage(THREE.DynamicDrawUsage)
    const box = instanced(4)
    const color = instanced(4)
    const dash = instanced(2)
    geometry.setAttribute('rectBox', box)
    geometry.setAttribute('rectColor', color)
    geometry.setAttribute('rectDash', dash)
    geometry.instanceCount = 0

    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false })
    const rect = attribute<'vec4'>('rectBox', 'vec4')
    material.positionNode = vec3(rect.xy.add(positionGeometry.xy.mul(rect.zw)), 0)
    // 矩形里离左边多少像素：虚线按它取模，画 on、空 off。
    const along = varying(positionGeometry.x.mul(rect.z))
    const pattern = varying(attribute<'vec2'>('rectDash', 'vec2'))
    const tint = varying(attribute<'vec4'>('rectColor', 'vec4'))
    const shaded = Fn(() => {
      Discard(pattern.x.greaterThan(0).and(mod(along, pattern.x.add(pattern.y)).greaterThanEqual(pattern.x)))
      return tint
    })()
    material.colorNode = shaded.rgb
    material.opacityNode = shaded.a
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 3.5
    return { mesh, geometry, box, color, dash }
  }

  private updateRects(rects: readonly HeatRect[]): void {
    const { geometry, box, color, dash } = this.rects
    const count = Math.min(rects.length, MAX_RECTS)
    for (let index = 0; index < count; index += 1) {
      const rect = rects[index]
      let parsed = this.colorCache.get(rect.color)
      if (!parsed) this.colorCache.set(rect.color, parsed = new THREE.Color(rect.color))
      box.setXYZW(index, rect.x, rect.y, rect.width, rect.height)
      color.setXYZW(index, parsed.r, parsed.g, parsed.b, rect.alpha)
      dash.setXY(index, rect.dash?.[0] ?? 0, rect.dash?.[1] ?? 0)
    }
    geometry.instanceCount = count
    this.rects.mesh.visible = count > 0
    box.needsUpdate = true
    color.needsUpdate = true
    dash.needsUpdate = true
  }

  /**
   * 气泡的实例化网格：2 × 2 的方块，每个实例一个中心、半径（CSS 像素）、卖出占比。2D 的方块平铺在画面上；
   * 3D 的中心在场景里，方块在视空间里展开、总朝着镜头，远小近大（three.js 的 SpriteNodeMaterial）。着色两边同一份（见 bubbleColor）。
   */
  private buildBubbles(dimensions: 2 | 3): BubbleMesh {
    const base = new THREE.PlaneGeometry(2, 2)
    const geometry = new THREE.InstancedBufferGeometry()
    geometry.index = base.index
    geometry.setAttribute('position', base.getAttribute('position'))
    const instanced = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX_BUBBLES * size), size).setUsage(THREE.DynamicDrawUsage)
    const center = instanced(dimensions)
    const radius = instanced(1)
    const sell = instanced(1)
    geometry.setAttribute('bubbleCenter', center)
    geometry.setAttribute('bubbleRadius', radius)
    geometry.setAttribute('bubbleSell', sell)
    geometry.instanceCount = 0

    const size = attribute<'float'>('bubbleRadius', 'float')
    const local = varying(positionGeometry.xy)
    const share = varying(attribute<'float'>('bubbleSell', 'float'))
    let material: THREE.NodeMaterial
    let shaded: THREE.Node<'vec4'>
    if (dimensions === 2) {
      material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: false, depthWrite: false })
      material.positionNode = vec3(attribute<'vec2'>('bubbleCenter', 'vec2').add(positionGeometry.xy.mul(size)), 0)
      // 半径多少像素，抗锯齿的那 1 像素就是半径的几分之一。
      const pixels = varying(size)
      shaded = this.bubbleColor(local, share, () => float(1).div(max(pixels, 1)))
    } else {
      const sprite = new THREE.SpriteNodeMaterial({ transparent: true, depthTest: true, depthWrite: false })
      sprite.positionNode = attribute<'vec3'>('bubbleCenter', 'vec3')
      sprite.scaleNode = size
      material = sprite
      // 透视下半径投到屏幕上多少像素各处不一样：按屏幕导数取 1 像素（梯度的长度，斜着也是 1 像素，跟 2D 一样）。
      shaded = this.bubbleColor(local, share, (r) => vec2(r.dFdx(), r.dFdy()).length())
    }
    material.colorNode = shaded.rgb
    material.opacityNode = shaded.a
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.renderOrder = 4
    mesh.visible = false
    return { mesh, geometry, center, radius, sell }
  }

  /**
   * 气泡的颜色：local 是方块里的位置（−1–1，y 朝上），share 是卖出占比，pixel(r) 给 1 像素是半径的几分之一（最外 1 像素抗锯齿）。
   * 返回颜色与覆盖度。
   */
  private bubbleColor(local: THREE.Node<'vec2'>, share: THREE.Node<'float'>, pixel: (r: THREE.Node<'float'>) => THREE.Node<'float'>): THREE.Node<'vec4'> {
    const buyColor = this.buyColor
    const sellColor = this.sellColor
    return Fn(() => {
      const r = sqrt(dot(local, local))
      // 屏幕导数要在丢片元之前取（WebGPU 的着色语言要求导数在一致的控制流里）。toVar 让它在这里就算成变量，
      // 不加的话 TSL 把表达式内联到用它的地方，也就是丢片元之后。
      const px = pixel(r).toVar()
      Discard(r.greaterThan(1))
      // 离正上方转过的角度占半圈的比例（左右对称）：上 0、左右 ½、下 1；卖出占比 s 的扇形就是这个比例小于 s 的部分。
      const turn = abs(atan(local.x, local.y)).div(Math.PI)
      const base = select(turn.lessThan(share), sellColor, buyColor)
      // 正面光：越靠边越暗（按球面法线朝外的程度）。
      const facing = sqrt(max(float(1).sub(r.mul(r)), 0))
      const lit = base.mul(facing.mul(1 - BUBBLE_EDGE).add(BUBBLE_EDGE))
      // 中间略偏下一块宽而柔的亮区。
      const glow = float(1).sub(smoothstep(BUBBLE_GLOW_INNER, BUBBLE_GLOW_RADIUS, local.sub(vec2(0, BUBBLE_GLOW_Y)).length()))
      const color = mix(lit.mul(glow.mul(BUBBLE_GLOW_GAIN).add(1)), vec3(1), glow.mul(BUBBLE_GLOW_WHITE))
      // 最外 1 像素抗锯齿，不描边。
      const cover = float(1).sub(smoothstep(float(1).sub(px), 1, r))
      return vec4(color, cover)
    })()
  }
}

/** 写 count 个气泡实例：第 slot 个由 place 写好中心（2D 画面里或 3D 场景里）并返回是哪个气泡。 */
function fillBubbles(target: BubbleMesh, count: number, place: (slot: number) => HeatBubble): void {
  const { geometry, center, radius, sell } = target
  for (let slot = 0; slot < count; slot += 1) {
    const bubble = place(slot)
    radius.setX(slot, bubble.radius)
    sell.setX(slot, bubble.sell)
  }
  geometry.instanceCount = count
  target.mesh.visible = count > 0
  center.needsUpdate = true
  radius.needsUpdate = true
  sell.needsUpdate = true
}

function heatTexture(data: Float32Array): THREE.DataTexture {
  const map = new THREE.DataTexture(data, HEAT_TILE_COLUMNS, HEAT_ROWS, THREE.RedFormat, THREE.FloatType)
  map.magFilter = THREE.NearestFilter
  map.minFilter = THREE.NearestFilter
  map.generateMipmaps = false
  map.needsUpdate = true
  return map
}
