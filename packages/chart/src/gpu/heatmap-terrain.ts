// SPDX-License-Identifier: AGPL-3.0-only
import * as THREE from 'three/webgpu'
import {
  Discard,
  Fn,
  attribute,
  cameraPosition,
  clamp,
  cross,
  dot,
  float,
  max,
  normalize,
  positionWorld,
  select,
  varying,
  vec3,
} from 'three/tsl'
import { HEAT_ROWS, HEAT_TILE_COLUMNS, HEAT_UNWRITTEN, type HeatGrid } from '../model/heat-grid'
import { MOTION, approach } from '../motion/motion'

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
/** 地面范围的余量（场景单位，CSS 像素）。 */
const EXTENT_SLACK = 0.5
/**
 * 围边往瓦片里缩进多少（格子的几成）：相邻两块瓦片的围边不在同一个面上，不会互相抢深度、闪成花点
 * （2026-10-08 在模拟行情里低角度看得到）。缩进的那一点斜面看不出来。
 */
const SKIRT_INSET = 0.05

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

/** 镜头离目标点多远（场景单位）：画面对角线 × distance。 */
const reachOf = (view: HeatCamera, width: number, height: number) => view.distance * Math.hypot(width, height)

/**
 * 在目标点那么远的地方，屏幕上一个 CSS 像素对着多少场景单位（画面高 height）。拖动换算成地面位移用，跟 placeCamera 同一套视野与距离。
 */
export function groundPerPixel(view: HeatCamera, width: number, height: number): number {
  return height > 0 ? (2 * reachOf(view, width, height) * Math.tan(((FOV / 2) * Math.PI) / 180)) / height : 0
}

/** 按镜头摆好 three.js 的透视相机（PerspectiveCamera）；画面 width × height（CSS 像素）就是地面那一块。文字层投影刻度也用它，跟 GPU 那层对得上。 */
export function placeCamera(camera: THREE.PerspectiveCamera, view: HeatCamera, width: number, height: number): void {
  const reach = reachOf(view, width, height)
  const x = view.target.x * width
  const z = -view.target.z * height
  camera.fov = FOV
  camera.aspect = width / height
  camera.near = reach / 100
  camera.far = reach * 10
  camera.position.set(
    x + reach * Math.cos(view.pitch) * Math.sin(view.yaw),
    reach * Math.sin(view.pitch),
    z + reach * Math.cos(view.pitch) * Math.cos(view.yaw),
  )
  camera.up.set(0, 1, 0)
  camera.lookAt(x, 0, z)
  camera.updateProjectionMatrix()
  camera.updateMatrixWorld()
}

/**
 * 挂单量立多高（场景单位）：跟颜色同一个归一化位置 t（截断之间 0–1），按 t² 乘最大高度；低于下截断或没挂单的贴地。
 * 气泡在 CPU 上按它找地形高度；着色器里抬顶点的是同一条规矩（terrainMaterial 的 raised），改一处要两处一起改。
 */
export function terrainLift(amount: number, lower: number, upper: number, height: number): number {
  const span = upper - lower
  if (!Number.isFinite(amount) || !Number.isFinite(span) || !Number.isFinite(height)) return 0
  if (amount <= 0 || amount < lower || span <= 1e-9) return 0
  const t = Math.min(1, Math.max(0, (amount - lower) / span))
  return t * t * height
}

/** 地形里的一层格子：从什么时刻起画（毫秒）。 */
export type TerrainLayer = { grid: HeatGrid; from: number }

/**
 * 多层格子各画哪一段：按顺序（粗的历史在下、细的实时在上），上面那层最早有数据的地方往右归它，下面那层画到那里为止
 * （2D 是后画的盖住，3D 有深度，得裁开）。最下面那层从头画；上面哪层还没数据就一段都不画。
 */
export function terrainLayers(grids: readonly HeatGrid[]): TerrainLayer[] {
  return grids.map((grid, index) => {
    if (index === 0) return { grid, from: -Infinity }
    const earliest = grid.earliest()
    return { grid, from: earliest === null ? Infinity : grid.timeOf(earliest) }
  })
}

/** 「现在」往右延伸那段：这一层格子的这一列从 from（毫秒）起铺到画面右边。 */
export type TerrainExtend = { grid: HeatGrid; column: number; from: number }

/** 地形的顶面由哪些数据定：各层格子画哪段、「现在」往右延伸那段、截断与最大高度（场景单位）。 */
export type TerrainSurface = {
  layers: readonly TerrainLayer[]
  extend: TerrainExtend | null
  lower: number
  upper: number
  height: number
  /** 「现在」往右延伸那段每档显示着的量（墙升降时是缓动中的量，见 easeLift）；不给按格子里那一列。 */
  extendAmount?: (level: number) => number
}

/** 挂单量在截断之间的位置 t（0–1，颜色与高度都按它）；低于下截断或没挂单是 0。 */
function positionOf(amount: number, lower: number, upper: number): number {
  const span = upper - lower
  if (!Number.isFinite(amount) || !Number.isFinite(span) || amount <= 0 || amount < lower || span <= 1e-9) return 0
  return Math.min(1, Math.max(0, (amount - lower) / span))
}

/**
 * 当前盘口（「现在」往右延伸那段）的墙升降：shown 是每档显示着的位置 t（截断之间 0–1，跟颜色、高度同一个归一化位置；没写过是 −1），
 * 往这一列的量换成的 t 按 MOTION.riseRate 指数逼近，中途再变时从当前显示的接着走。在截断之间的位置上缓动，大墙远超上截断时
 * 也是整段地升落，不会一下到顶、或者在顶上停一会儿再落。高度差到半个像素以内（按 t² × 最大高度算，跟自动缩放一样），
 * 或者目标、显示着的没写过时直接到位。dt 是秒。返回还有没到位的。
 */
export function easeLift(
  shown: Float32Array,
  amounts: ArrayLike<number>,
  lower: number,
  upper: number,
  height: number,
  dt: number,
): boolean {
  let moving = false
  for (let index = 0; index < shown.length; index += 1) {
    const amount = amounts[index]
    const goal = amount < 0 ? HEAT_UNWRITTEN : positionOf(amount, lower, upper)
    if (goal < 0 || shown[index] < 0) {
      shown[index] = goal
      continue
    }
    const next = approach(shown[index], goal, MOTION.riseRate, dt)
    if (Math.abs(next * next - goal * goal) * height <= SETTLE_PIXELS) shown[index] = goal
    else {
      shown[index] = next
      moving = true
    }
  }
  return moving
}

/** 墙升降差到这么多像素以内就直接到位（照自动缩放：差不到半个像素）。 */
const SETTLE_PIXELS = 0.5

/** 显示着的位置 t 换回量（给着色器与找高度用，跟 terrainLift 同一套截断）：0 是贴地（画底色），没写过照旧是负数。 */
export function shownAmount(position: number, lower: number, upper: number): number {
  return position <= 0 ? position : lower + position * (upper - lower)
}

/** ownerAt 的返回值：这个时刻归「现在」往右延伸那段画。 */
const EXTEND = -1

/** 这个时刻归谁画：「现在」往右延伸那段（EXTEND）、第几层格子，或者谁都不画（null）。 */
function ownerAt(surface: TerrainSurface, time: number): number | null {
  if (surface.extend && time >= surface.extend.from) return EXTEND
  for (let index = surface.layers.length - 1; index >= 0; index -= 1)
    if (time >= surface.layers[index].from) return index
  return null
}

/**
 * 按 owner 那一份数据算顶面高度，跟地形网格（tileTerrainGeometry）一样：沿时间在相邻两列的中间（顶点）之间线性插值；
 * 瓦片接缝两边各半列是平的（取靠边那列的量），接缝处上下一下；没写过的列是空洞、贴地。
 * before：正好落在接缝上时取左边的高度（贴线时在同一个 x 上先左后右落两点）。
 */
function heightIn(surface: TerrainSurface, owner: number | null, time: number, level: number, before = false): number {
  const { extend, lower, upper, height } = surface
  if (owner === null) return 0
  if (owner === EXTEND)
    return terrainLift(
      surface.extendAmount ? surface.extendAmount(level) : extend!.grid.amount(extend!.column, level),
      lower,
      upper,
      height,
    )
  const grid = surface.layers[owner].grid
  const at = time / grid.columnMs - 0.5
  const column = Math.floor(at)
  const f = at - column
  if ((column + 1) % HEAT_TILE_COLUMNS === 0) {
    const edge = (column + 1) * grid.columnMs
    return liftOf(surface, grid, time < edge || (before && time === edge) ? column : column + 1, level)
  }
  return f === 0
    ? liftOf(surface, grid, column, level)
    : liftOf(surface, grid, column, level) * (1 - f) + liftOf(surface, grid, column + 1, level) * f
}

/** 格子里一列一档立多高；没写过的列贴地。 */
function liftOf(surface: TerrainSurface, grid: HeatGrid, column: number, level: number): number {
  return grid.has(column) ? terrainLift(grid.amount(column, level), surface.lower, surface.upper, surface.height) : 0
}

/**
 * 某时刻某档的地形顶面多高（场景单位），跟画出来的地形同一份数据：「现在」往右延伸那段取最新一列；别处取画着这个时刻的那层
 * （见 terrainLayers），跟地形网格一样沿时间插值、接缝处上下。档取整（第 L 档占 [L − 0.5, L + 0.5)）。
 */
export function liftAt(surface: TerrainSurface, time: number, level: number): number {
  return heightIn(surface, ownerAt(surface, time), time, Math.round(level))
}

/** 地面上的一点：时间（毫秒）、档。 */
export type GroundPoint = { time: number; level: number }

/** 贴线用的地面：顶面加上时间、档换成场景里 x、z 的换算（z 是负的）。 */
export type TerrainGround = TerrainSurface & { xOf: (time: number) => number; zOf: (level: number) => number }

type Push = (time: number, z: number, y: number) => void

/**
 * 把地面上的一条折线贴到地形顶面上，场景里的点（x, y, z）依次追加到 out。相邻两点同一档时沿时间走，同一时刻时跨档
 * （两样都变的先沿时间走到那个时刻再跨档）；档取整，不是有限数的点跳过。
 * 沿时间走时在每列中间（地形的顶点）各落一点，瓦片接缝、换了归谁画的地方（上一层、「现在」往右延伸那段）在同一个 x 上下一下；
 * 跨档时在档与档的分界处上下墙。这样线跟地形顶面一样起伏，不埋进去也不悬空。一样高的一串点只留两头。
 * 点要在画面附近（宿主给的是看得见的那段）：沿时间走一列落一点，跨很长的时间会落很多点。
 */
export function drapePath(points: readonly GroundPoint[], ground: TerrainGround, out: number[]): void {
  const push: Push = (time, z, y) => {
    const n = out.length
    const x = ground.xOf(time)
    if (n >= 3 && out[n - 3] === x && out[n - 2] === y && out[n - 1] === z) return
    // 跟前两个点一样高、在同一档上：三点共线，挪掉中间那个（线是直的，点数少得多）。
    if (n >= 6 && out[n - 2] === y && out[n - 5] === y && out[n - 1] === z && out[n - 4] === z) {
      out[n - 3] = x
      return
    }
    out.push(x, y, z)
  }
  let previous: GroundPoint | null = null
  for (const point of points) {
    if (!Number.isFinite(point.time) || !Number.isFinite(point.level)) continue
    const level = Math.round(point.level)
    if (!previous) push(point.time, ground.zOf(level), heightIn(ground, ownerAt(ground, point.time), point.time, level))
    else {
      if (previous.time !== point.time) alongTime(ground, previous.time, point.time, previous.level, push)
      if (previous.level !== level) acrossLevels(ground, point.time, previous.level, level, push)
    }
    previous = { time: point.time, level }
  }
}

/**
 * 一段线（场景里两头的 x、z）落在地面那一块（x 在 0–width、z 在 −height–0）里的部分：返回沿线的起止比例（0–1），整段在外面给 null。
 * 贴地线出了地面（往左多半列、档在看得见的范围外）就不画，跟地形、气泡一样。
 */
export function clipToGround(
  x0: number,
  z0: number,
  x1: number,
  z1: number,
  width: number,
  height: number,
): [number, number] | null {
  // 按 x、z 两个方向各夹一次（Liang–Barsky）。
  const x = clipAxis(x0, x1 - x0, 0, width, 0, 1)
  const z = x && clipAxis(z0, z1 - z0, -height, 0, x[0], x[1])
  return z && z[0] < z[1] ? z : null
}

/** 沿一个方向把线段（起点 p、增量 d）夹到 [min, max]，在已有的起止比例 [from, to] 上收窄；整段在外面给 null。 */
function clipAxis(p: number, d: number, min: number, max: number, from: number, to: number): [number, number] | null {
  if (d === 0) return p < min || p > max ? null : [from, to]
  const a = (min - p) / d
  const b = (max - p) / d
  return [Math.max(from, Math.min(a, b)), Math.min(to, Math.max(a, b))]
}

/**
 * 折线（x, y, z 依次排）拆成要画的线段交给 emit：实线一段一段原样给；虚线沿线按长度画 on、空 off，跨过拐点接着数。
 * emit 返回 false 就停（装满了）。
 */
export function dashPolyline(
  polyline: readonly number[],
  dash: readonly [number, number] | undefined,
  emit: (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => boolean,
): void {
  const on = dash ? dash[0] : Infinity
  const period = dash ? dash[0] + dash[1] : Infinity
  let phase = 0
  for (let index = 0; index + 5 < polyline.length; index += 3) {
    const x0 = polyline[index]
    const y0 = polyline[index + 1]
    const z0 = polyline[index + 2]
    const dx = polyline[index + 3] - x0
    const dy = polyline[index + 4] - y0
    const dz = polyline[index + 5] - z0
    const length = Math.hypot(dx, dy, dz)
    for (let s = 0; s < length;) {
      const drawing = phase < on
      const step = Math.min(drawing ? on - phase : period - phase, length - s)
      if (drawing) {
        const f0 = s / length
        const f1 = (s + step) / length
        if (!emit(x0 + dx * f0, y0 + dy * f0, z0 + dz * f0, x0 + dx * f1, y0 + dy * f1, z0 + dz * f1)) return
      }
      s += step
      phase = on === Infinity ? 0 : (phase + step) % period
    }
  }
}

/** 沿时间从 t0 走到 t1（同一档）：每个落点先按左边过来的高度落，再按右边的（一样高时去重）。 */
function alongTime(ground: TerrainGround, t0: number, t1: number, level: number, push: Push): void {
  const z = ground.zOf(level)
  let time = t0
  let owner = ownerAt(ground, time)
  push(time, z, heightIn(ground, owner, time, level))
  while (time < t1) {
    const next = Math.min(t1, nextBreak(ground, owner, time))
    push(next, z, heightIn(ground, owner, next, level, true))
    time = next
    owner = ownerAt(ground, time)
    push(time, z, heightIn(ground, owner, time, level))
  }
}

/** 沿时间走时下一个要落点的时刻：这层下一列的中间、下一道瓦片接缝、上一层开始画的地方、「现在」往右延伸那段的起点，取最近的。 */
function nextBreak(ground: TerrainGround, owner: number | null, time: number): number {
  let next = Infinity
  if (owner !== null && owner !== EXTEND) {
    const { columnMs } = ground.layers[owner].grid
    let column = Math.floor(time / columnMs - 0.5) + 1
    if ((column + 0.5) * columnMs <= time) column += 1
    next = Math.min(
      (column + 0.5) * columnMs,
      (Math.floor(time / columnMs / HEAT_TILE_COLUMNS) + 1) * HEAT_TILE_COLUMNS * columnMs,
    )
  }
  for (const layer of ground.layers) if (layer.from > time) next = Math.min(next, layer.from)
  if (ground.extend && ground.extend.from > time) next = Math.min(next, ground.extend.from)
  return next
}

/** 同一时刻从 l0 档跨到 l1 档（都是整数）：每道档与档的分界处先在这一档的高度、再在下一档的高度各落一点（上下墙）。 */
function acrossLevels(ground: TerrainGround, time: number, l0: number, l1: number, push: Push): void {
  const owner = ownerAt(ground, time)
  const step = l1 > l0 ? 1 : -1
  push(time, ground.zOf(l0), heightIn(ground, owner, time, l0))
  for (let k = 0; k < Math.abs(l1 - l0); k += 1) {
    const level = l0 + k * step
    const z = ground.zOf(level + step / 2)
    push(time, z, heightIn(ground, owner, time, level))
    push(time, z, heightIn(ground, owner, time, level + step))
  }
  push(time, ground.zOf(l1), heightIn(ground, owner, time, l1))
}

/** 把场景里的点投到画面上：文字层按它在 3D 里摆刻度，跟 GPU 那层用同一个镜头（placeCamera）。 */
export type GroundProjector = {
  /** 场景里一点（x 时间、y 高度、z 是负的档，单位是 2D 画面的 CSS 像素）在画面上哪（CSS 像素，原点左上）；在镜头后面给 null。 */
  project(x: number, y: number, z: number): [number, number] | null
  /** 镜头在场景里的位置。 */
  eye: { x: number; y: number; z: number }
}

/** 按镜头做一个投影：画面 width × height（CSS 像素）。 */
export function groundProjector(view: HeatCamera, width: number, height: number): GroundProjector {
  const camera = new THREE.PerspectiveCamera()
  placeCamera(camera, view, width, height)
  const point = new THREE.Vector3()
  return {
    project(x, y, z) {
      point.set(x, y, z).applyMatrix4(camera.matrixWorldInverse)
      if (point.z > -camera.near) return null
      point.applyMatrix4(camera.projectionMatrix)
      return [((point.x + 1) / 2) * width, ((1 - point.y) / 2) * height]
    },
    eye: { x: camera.position.x, y: camera.position.y, z: camera.position.z },
  }
}

/** 地形网格里的一列顶点：在瓦片里的横向位置 u、取量的位置，是不是贴地的围边。 */
type TerrainColumn = { u: number; sample: number; floor?: boolean }

/**
 * 地形网格（以瓦片为 1 × 1）：沿时间方向按 columns 一列一列顶点，沿价格方向每档两行顶点、取同一档的量（平顶），
 * 上一档的上沿与下一档的下沿在同一个位置，连起来就是竖直的墙。四周各多一圈贴地的顶点（围边）：瓦片与瓦片拼接处
 * 两边的高度不一样时，各自往地面立一道墙，不留透光的缝。属性 terrain = (u, v, 取量 u, 取量 v)，terrainFloor = 1 是贴地。
 */
export function terrainGeometry(columns: readonly TerrainColumn[]): THREE.BufferGeometry {
  const rows = HEAT_ROWS * 2 + 2
  const data = new Float32Array(columns.length * rows * 4)
  const floor = new Float32Array(columns.length * rows)
  columns.forEach((column, i) => {
    for (let j = 0; j < rows; j += 1) {
      // 第 0 行与最后一行是围边；其余每档两行：上一档的上沿、下一档的下沿。
      const level = Math.min(HEAT_ROWS - 1, Math.max(0, Math.floor((j - 1) / 2)))
      const v =
        j === 0
          ? SKIRT_INSET / HEAT_ROWS
          : j === rows - 1
            ? 1 - SKIRT_INSET / HEAT_ROWS
            : (level + ((j - 1) % 2)) / HEAT_ROWS
      data.set([column.u, v, column.sample, (level + 0.5) / HEAT_ROWS], (i * rows + j) * 4)
      floor[i * rows + j] = column.floor || j === 0 || j === rows - 1 ? 1 : 0
    }
  })
  // 三角形按「一条一条横带」排（外层沿价格、内层沿时间），只画看得见的那几档时用 drawRange 取连续的一段（见 showLevels）。
  const index = new Uint32Array((columns.length - 1) * (rows - 1) * 6)
  let k = 0
  for (let j = 0; j < rows - 1; j += 1) {
    for (let i = 0; i < columns.length - 1; i += 1) {
      const a = i * rows + j
      const b = a + rows
      index.set([a, b, a + 1, a + 1, b, b + 1], k)
      k += 6
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('terrain', new THREE.BufferAttribute(data, 4))
  geometry.setAttribute('terrainFloor', new THREE.BufferAttribute(floor, 1))
  // three.js 要一个 position 来算包围盒；位置其实在着色器里算（视锥裁剪关掉）。
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(columns.length * rows * 3), 3))
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  quadsPerStrip.set(geometry, columns.length - 1)
  return geometry
}

/** 每条横带几个四边形（= 顶点列数 − 1），showLevels 换算 drawRange 用。 */
const quadsPerStrip = new WeakMap<THREE.BufferGeometry, number>()

/** 共用顶点与三角形、自己有 drawRange 的一份：每块瓦片只画自己看得见的那几档。 */
export function terrainView(shared: THREE.BufferGeometry): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry()
  for (const name of ['terrain', 'terrainFloor', 'position']) geometry.setAttribute(name, shared.getAttribute(name))
  geometry.setIndex(shared.getIndex())
  quadsPerStrip.set(geometry, quadsPerStrip.get(shared)!)
  return geometry
}

/** 只画瓦片里第 first–last 档（含两头），连同它们跟上下邻档之间的墙（到了瓦片边上就是围边）；一档都没有时什么都不画。 */
export function showLevels(geometry: THREE.BufferGeometry, first: number, last: number): void {
  const quads = quadsPerStrip.get(geometry)!
  const from = Math.max(0, first)
  const to = Math.min(HEAT_ROWS - 1, last)
  if (to < from) {
    geometry.setDrawRange(0, 0)
    return
  }
  // 第 L 档的平顶是第 2L + 1 条横带，它下面的墙（或围边）是第 2L 条，上面的是第 2L + 2 条。
  geometry.setDrawRange(from * 2 * quads * 6, (to * 2 + 2 - from * 2 + 1) * quads * 6)
}

/** 瓦片用的网格：每列中间一列顶点，两头各补一列到瓦片边上（取最边上那列的量），再各一圈贴地的围边。 */
export function tileTerrainGeometry(): THREE.BufferGeometry {
  const centers = Array.from({ length: HEAT_TILE_COLUMNS }, (_, column) => (column + 0.5) / HEAT_TILE_COLUMNS)
  const first = centers[0]
  const last = centers[HEAT_TILE_COLUMNS - 1]
  return terrainGeometry([
    { u: SKIRT_INSET / HEAT_TILE_COLUMNS, sample: first, floor: true },
    { u: 0, sample: first },
    ...centers.map((u) => ({ u, sample: u })),
    { u: 1, sample: last },
    { u: 1 - SKIRT_INSET / HEAT_TILE_COLUMNS, sample: last, floor: true },
  ])
}

/** 「现在」往右延伸那段用的网格：横向只有两头（取同一列，见材质的 sampleU），两头各一圈围边。 */
export function lineTerrainGeometry(): THREE.BufferGeometry {
  return terrainGeometry([
    { u: 0, sample: 0, floor: true },
    { u: 0, sample: 0 },
    { u: 1, sample: 0 },
    { u: 1, sample: 0, floor: true },
  ])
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
  /** 地面范围：地面那一块的宽、高，与这层格子画到哪为止（x 超过它的不画，让上面一层盖住）。 */
  extent: THREE.Node<'vec3'>
}

/** 地形的材质：顶点按挂单量抬高，片元按跟 2D 同一套颜色、加平面光照（法线按屏幕导数求，墙与顶面分得开）。 */
export function terrainMaterial(inputs: TerrainInputs): THREE.MeshBasicNodeMaterial {
  const material = new THREE.MeshBasicNodeMaterial({ depthTest: true, depthWrite: true, side: THREE.DoubleSide })
  const cell = attribute<'vec4'>('terrain', 'vec4')
  const sampleU = varying(inputs.sampleU ?? cell.z)
  const sampleV = varying(cell.w)
  const amount = varying(inputs.amount(inputs.sampleU ?? cell.z, cell.w))
  const span = inputs.upper.sub(inputs.lower)
  const safeSpan = max(span, float(1e-9))
  const t = clamp(amount.sub(inputs.lower).div(safeSpan), 0, 1)
  // 高度按 t² 起：中等的挂单贴着地起伏，大挂单才立成墙（ATAS：大挂单从亮线变成一眼认得出的墙）。仍是越热越高。
  // 跟 terrainLift 是同一条规矩（气泡按那个找高度），退化区间 span <= 1e-9 时贴地不除零。
  const raised = select(
    amount.lessThan(inputs.lower).or(amount.lessThanEqual(0)).or(span.lessThanEqual(1e-9)),
    float(0),
    t.mul(t).mul(inputs.height),
  )
  const lift = raised.mul(float(1).sub(attribute<'float'>('terrainFloor', 'float')))
  material.positionNode = vec3(cell.x, lift, cell.y.negate())
  material.colorNode = Fn(() => {
    Discard(amount.lessThan(0))
    // 只画地面那一块（2D 画面的大小）；下面那层画到上面那层有数据的地方为止。留半个单位的余量：正好落在边上的面
    // （「现在」往右延伸那段的右端就在画面右边上）按浮点误差一半丢一半留，会闪成花点。
    const extent = inputs.extent
    const edge = float(EXTENT_SLACK)
    Discard(
      positionWorld.x
        .lessThan(edge.negate())
        .or(positionWorld.x.greaterThan(extent.x.add(edge)))
        .or(positionWorld.x.greaterThan(extent.z.add(edge))),
    )
    Discard(positionWorld.z.greaterThan(edge).or(positionWorld.z.lessThan(extent.y.negate().sub(edge))))
    const rawFacing = cross(positionWorld.dFdx(), positionWorld.dFdy())
    const safeFacing = select(dot(rawFacing, rawFacing).greaterThan(1e-12), rawFacing, vec3(0, 1, 0))
    const facing = normalize(safeFacing)
    const normal = select(dot(facing, cameraPosition.sub(positionWorld)).lessThan(0), facing.negate(), facing)
    const light = max(dot(normal, vec3(LIGHT.x, LIGHT.y, LIGHT.z)), 0)
      .mul(1 - AMBIENT)
      .add(AMBIENT)
    // 颜色按格子取、不沿墙渐变：墙面上取量的位置夹在两档（或两列）之间，取大的那格（墙是它立起来的），整面一个颜色；
    // 正好落在格子中间时两边取同一格（留一点余量，免得浮点误差取到隔壁）。
    const row = sampleV.mul(HEAT_ROWS).sub(0.5)
    const column = sampleU.mul(HEAT_TILE_COLUMNS).sub(0.5)
    const at = (c: THREE.Node<'float'>, r: THREE.Node<'float'>) =>
      inputs.amount(c.add(0.5).div(HEAT_TILE_COLUMNS), r.add(0.5).div(HEAT_ROWS))
    const [c0, c1] = [column.add(0.01).floor(), column.sub(0.01).ceil()]
    const [r0, r1] = [row.add(0.01).floor(), row.sub(0.01).ceil()]
    return inputs.color(max(max(at(c0, r0), at(c0, r1)), max(at(c1, r0), at(c1, r1)))).mul(light)
  })()
  return material
}
