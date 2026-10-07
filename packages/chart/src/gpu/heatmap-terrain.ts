import * as THREE from 'three/webgpu'
import { Discard, Fn, attribute, cameraPosition, clamp, cross, dot, float, max, normalize, positionWorld, select, varying, vec3 } from 'three/tsl'
import { HEAT_ROWS, HEAT_TILE_COLUMNS } from '../model/heat-grid'

// 热力图的 3D 模式（ATAS Heatmap 的 3D）：把 2D 的画面平放在地上，挂单量立成高度——地形。
// 照 ATAS 公开的描述（https://atas.net/blog/best-heatmap-trading-software-2026/）：大挂单从亮线变成陡峭的墙。
// - 坐标：横向（x）是时间、纵深（−z）是档、高度（y）是挂单量，单位都是 2D 画面里的 CSS 像素，所以地面那一块就是 2D 的画面。
// - 高度跟颜色用同一个归一化位置 t（截断之间 0–1），按 t² 乘最大高度：越热越高、大挂单才立成墙；低于下截断的贴地。
// - 沿价格方向每档平顶、档与档之间竖直（墙，也跟 2D「每档撑满整档高」一致）；沿时间方向逐列平滑。
// - 顶点在着色器里从 2D 同一张瓦片纹理取量，数据只存一份。

/** 地形最高多高：画面高度（可见的价格范围）的几成。 */
export const TERRAIN_HEIGHT = 1 / 3
/** 透视镜头的竖直视野（度）。 */
const FOV = 30
/** 光照：环境光占几成，其余按朝光的程度给（光从上方偏左前来）。 */
const AMBIENT = 0.5
const LIGHT = new THREE.Vector3(-0.35, 1, 0.55).normalize()

/** 3D 的镜头：绕着地面上的一个目标点转。 */
export type HeatCamera = {
  /** 绕竖直轴转到哪（弧度）：0 在正前方（时间往右、价格往远处走），正的往右转。 */
  yaw: number
  /** 俯角（弧度）：0 平视，越大越从上往下看（到不了 π/2）。 */
  pitch: number
  /** 离目标多远：画面对角线的倍数。 */
  distance: number
  /** 看向地面上哪一点：横向（时间）与纵深（档）都按画面算，0–1。 */
  target: { x: number; z: number }
}

/** 按镜头摆好透视相机；画面 width × height（CSS 像素）就是地面那一块。文字层投影刻度也用它，跟 GPU 那层对得上。 */
export function placeCamera(camera: THREE.PerspectiveCamera, view: HeatCamera, width: number, height: number): void {
  const reach = view.distance * Math.hypot(width, height)
  const x = view.target.x * width
  const z = -view.target.z * height
  camera.fov = FOV
  camera.aspect = width / height
  camera.near = reach / 100
  camera.far = reach * 10
  camera.position.set(x + reach * Math.cos(view.pitch) * Math.sin(view.yaw), reach * Math.sin(view.pitch), z + reach * Math.cos(view.pitch) * Math.cos(view.yaw))
  camera.up.set(0, 1, 0)
  camera.lookAt(x, 0, z)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

/**
 * 地形网格（以瓦片为 1 × 1）：沿时间方向在 us 处各一列顶点（samples 是它取量的位置），沿价格方向每档两行顶点、取同一档的量（平顶），
 * 上一档的上沿与下一档的下沿在同一个位置，连起来就是竖直的墙。属性 terrain = (u, v, 取量 u, 取量 v)。
 */
export function terrainGeometry(us: readonly number[], samples: readonly number[]): THREE.BufferGeometry {
  const rows = HEAT_ROWS * 2
  const data = new Float32Array(us.length * rows * 4)
  us.forEach((u, i) => {
    for (let row = 0; row < HEAT_ROWS; row += 1) {
      for (let edge = 0; edge < 2; edge += 1) {
        const at = (i * rows + row * 2 + edge) * 4
        data.set([u, (row + edge) / HEAT_ROWS, samples[i], (row + 0.5) / HEAT_ROWS], at)
      }
    }
  })
  // 三角形按「一条一条横带」排（外层沿价格、内层沿时间），只画看得见的那几档时用 drawRange 取连续的一段（见 showRows）。
  const index = new Uint32Array((us.length - 1) * (rows - 1) * 6)
  let k = 0
  for (let j = 0; j < rows - 1; j += 1) {
    for (let i = 0; i < us.length - 1; i += 1) {
      const a = i * rows + j
      const b = a + rows
      index.set([a, b, a + 1, a + 1, b, b + 1], k)
      k += 6
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('terrain', new THREE.BufferAttribute(data, 4))
  // three.js 要一个 position 来算包围盒；位置其实在着色器里算（视锥裁剪关掉）。
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(us.length * rows * 3), 3))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  geometry.userData.columns = us.length
  return geometry
}

/** 共用顶点与三角形、自己有 drawRange 的一份：每块瓦片只画自己看得见的那几档。 */
export function terrainView(shared: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('terrain', shared.getAttribute('terrain'))
  geometry.setAttribute('position', shared.getAttribute('position'))
  geometry.setIndex(shared.getIndex())
  geometry.userData.columns = shared.userData.columns
  return geometry
}

/** 只画第 first–last 档（瓦片里的行号，含两头），连同它们跟上下邻档之间的墙；一档都没有时什么都不画。 */
export function showRows(geometry: THREE.BufferGeometry, first: number, last: number): void {
  const quads = (geometry.userData.columns as number) - 1
  if (last < first) {
    geometry.setDrawRange(0, 0)
    return
  }
  const from = Math.max(0, first * 2 - 1)
  const to = Math.min(HEAT_ROWS * 2 - 2, last * 2 + 1)
  geometry.setDrawRange(from * quads * 6, (to - from + 1) * quads * 6)
}

/** 瓦片用的网格：每列中间一列顶点，两头各补一列到瓦片边上（取最边上那列的量），瓦片之间接得上。 */
export function tileTerrainGeometry(): THREE.BufferGeometry {
  const centers = Array.from({ length: HEAT_TILE_COLUMNS }, (_, column) => (column + 0.5) / HEAT_TILE_COLUMNS)
  return terrainGeometry([0, ...centers, 1], [centers[0], ...centers, centers[HEAT_TILE_COLUMNS - 1]])
}

export type TerrainInputs = {
  /** 取挂单量：给取量的 (u, v)，返回量（没写过是负数）。 */
  amount: (u: THREE.Node<'float'>, v: THREE.Node<'float'>) => THREE.Node<'float'>
  /** 取量的 u 不跟着顶点走时给它（「现在」往右延伸那段只取一列）。 */
  sampleU?: THREE.Node<'float'>
  /** 挂单量 → 颜色（跟 2D 同一套：低于下截断是底色）。 */
  color: (amount: THREE.Node<'float'>) => THREE.Node<'vec3'>
  lower: THREE.Node<'float'>
  upper: THREE.Node<'float'>
  /** 最大高度（场景单位）。 */
  height: THREE.Node<'float'>
  /** 地面那一块的宽、高，与这层格子画到哪为止（x 超过它的不画，让上面一层盖住）。 */
  clip: THREE.Node<'vec3'>
}

/** 地形的材质：顶点按挂单量抬高，片元按跟 2D 同一套颜色、加平面光照（法线按屏幕导数求，墙与顶面分得开）。 */
export function terrainMaterial(inputs: TerrainInputs): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ depthTest: true, depthWrite: true, side: THREE.DoubleSide })
  const cell = attribute<'vec4'>('terrain', 'vec4')
  const sampleU = varying(inputs.sampleU ?? cell.z)
  const sampleV = varying(cell.w)
  const amount = varying(inputs.amount(inputs.sampleU ?? cell.z, cell.w))
  const t = clamp(amount.sub(inputs.lower).div(inputs.upper.sub(inputs.lower)), 0, 1)
  // 高度按 t² 起：中等的挂单贴着地起伏，大挂单才立成墙（ATAS：大挂单从亮线变成一眼认得出的墙）。仍是越热越高。
  const lift = select(amount.lessThan(inputs.lower).or(amount.lessThanEqual(0)), float(0), t.mul(t).mul(inputs.height))
  material.positionNode = vec3(cell.x, lift, cell.y.negate())
  material.colorNode = Fn(() => {
    Discard(amount.lessThan(0))
    // 只画地面那一块（2D 画面的大小）；下面那层画到上面那层有数据的地方为止。
    const clip = inputs.clip
    Discard(positionWorld.x.lessThan(0).or(positionWorld.x.greaterThan(clip.x)).or(positionWorld.x.greaterThan(clip.z)))
    Discard(positionWorld.z.greaterThan(0).or(positionWorld.z.lessThan(clip.y.negate())))
    const facing = normalize(cross(positionWorld.dFdx(), positionWorld.dFdy()))
    const normal = select(dot(facing, cameraPosition.sub(positionWorld)).lessThan(0), facing.negate(), facing)
    const light = max(dot(normal, vec3(LIGHT.x, LIGHT.y, LIGHT.z)), 0).mul(1 - AMBIENT).add(AMBIENT)
    // 颜色按格子取、不沿墙渐变：墙面上取量的位置夹在两档（或两列）之间，取大的那格（墙是它立起来的），整面一个颜色；
    // 正好落在格子中间时两边取同一格（留一点余量，免得浮点误差取到隔壁）。
    const row = sampleV.mul(HEAT_ROWS).sub(0.5)
    const column = sampleU.mul(HEAT_TILE_COLUMNS).sub(0.5)
    const at = (c: THREE.Node<'float'>, r: THREE.Node<'float'>) => inputs.amount(c.add(0.5).div(HEAT_TILE_COLUMNS), r.add(0.5).div(HEAT_ROWS))
    const [c0, c1] = [column.add(0.01).floor(), column.sub(0.01).ceil()]
    const [r0, r1] = [row.add(0.01).floor(), row.sub(0.01).ceil()]
    return inputs.color(max(max(at(c0, r0), at(c0, r1)), max(at(c1, r0), at(c1, r1)))).mul(light)
  })()
  return material
}
