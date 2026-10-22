// SPDX-License-Identifier: AGPL-3.0-only
import { TERRAIN_HEIGHT, groundPerPixel, groundProjector, type HeatCamera } from '@katanaview/chart/gpu'
import { clamp, wheelFactor } from './heatmap-viewport'

// 热力图 3D 模式的镜头（规格 #58、#60）。操作照 three.js 的轨道镜头（OrbitControls）约定：拖动旋转、滚轮缩放、右键拖动平移，
// 双击复位并回到实时。镜头绕地面上的目标点转；目标点按画面算，地面跟着时间走，所以跟随实时时镜头自然跟着最新时刻。
// 右键拖动不挪目标点，而是照 2D 的拖动挪看的那一段时间与价格（离开跟随实时的规矩跟 2D 一样，见画家）。
// 只给画图 Worker 用：这里引了图表包 /gpu 的值，主线程引它会把 three.js 带进主线程的包。

/** 默认从右前上方斜看：偏航约 30°（正的往右转，镜头在右前方）、俯角约 35°。目标点与距离按画面算（defaultCamera），这里的目标只是起算点。 */
const DEFAULT_VIEW = { yaw: 0.52, pitch: 0.61, target: { x: 0.5, z: 0.5 } }
/** 默认镜头下地形离画面四边至少留多少（CSS 像素）：靠镜头那条边下面放得下时间刻度（偏移 6 + 字高 16）。 */
const FIT_PADDING = 24
/** 找默认距离时二分几次：距离的上下限之间分到约万分之二。 */
const FIT_STEPS = 14
/** 摆正目标点、再找距离，来回几轮（2026-10-09 量：宽、方、小的面板四轮后外框中心跟画面中心都差不到一像素）。 */
const FIT_ROUNDS = 4
/**
 * 默认镜头的目标点只在地面中间这一块（横竖都按画面算，每边让出四分之一）：窄高的面板里外框中心悬得高，
 * 要居中得把目标往远处、往左推到地面边上（300 × 900 时推到横向 0.16），绕着转时整块地形甩着走。
 */
const TARGET_RANGE = [0.25, 0.75] as const

/** 俯角的上下限（弧度）：不贴地、也不到正上方（正上方时「朝上」没有定义）。 */
export const MIN_PITCH = 0.05
export const MAX_PITCH = 1.45
/** 离目标多远的上下限（画面对角线的倍数）。上限要够窄高的面板放下整块地形（300 × 900 的默认距离约 5.1）。 */
export const MIN_DISTANCE = 0.4
export const MAX_DISTANCE = 6

/** 右键拖动时纵向位移按俯角拉长，俯角很低时拉得太长：sin(俯角) 最小按这个算（约 14.5°）。 */
const MIN_PAN_SINE = 0.25

/**
 * 默认镜头（规格 #58：整块地面都在画面里），照地图的「缩放到范围」（Mapbox fitBounds 带像素边距）：朝向固定；
 * 整块地形（地面连同最高的墙）在画面上的外框居中，距离取它都落在画面里（四边留 FIT_PADDING）的最近那个。
 * 宽的面板拉近、窄高的拉远，各种长宽比下都看得全又不空；当前盘口的墙常在地面最右边，最高的也不顶出画面。
 * - 距离：镜头沿视线往后退时，场景里每一点在画面上都往中心（目标点）收，「放得下」随距离单调，所以二分；上限还放不下（面板太小）就用上限。
 * - 目标：外框中心偏了多少，就照右键拖动的换算（groundDrag）挪目标；挪了再找距离，来回几轮。目标只在地面中间那一块（TARGET_RANGE）里挪。
 */
export function defaultCamera(width: number, height: number): HeatCamera {
  let camera: HeatCamera = { ...DEFAULT_VIEW, distance: MAX_DISTANCE }
  // 还没量到画面（大小是 0）时投影没有意义，先给起算的那个。
  if (width <= 0 || height <= 0) return camera
  for (let round = 0; round < FIT_ROUNDS; round += 1) {
    camera = { ...camera, distance: fitDistance(camera, width, height) }
    const corners = terrainCorners(camera, width, height)
    if (corners.some((point) => point === null)) break
    const xs = corners.map((point) => point![0])
    const ys = corners.map((point) => point![1])
    const off = groundDrag(
      camera,
      (Math.min(...xs) + Math.max(...xs) - width) / 2,
      (Math.min(...ys) + Math.max(...ys) - height) / 2,
      width,
      height,
    )
    const [low, high] = TARGET_RANGE
    camera = {
      ...camera,
      target: {
        x: clamp(camera.target.x + off.time / width, low, high),
        z: clamp(camera.target.z - off.price / height, low, high),
      },
    }
  }
  return { ...camera, distance: fitDistance(camera, width, height) }
}

/**
 * 整块地形的外框（地面是画面那一块：x 0–width，z −height–0；最高 TERRAIN_HEIGHT × height）八个角投到画面上哪；在镜头后面的给 null。
 */
function terrainCorners(camera: HeatCamera, width: number, height: number): ([number, number] | null)[] {
  const { project } = groundProjector(camera, width, height)
  return [0, TERRAIN_HEIGHT * height].flatMap((y) =>
    [
      [0, 0],
      [width, 0],
      [0, -height],
      [width, -height],
    ].map(([x, z]) => project(x, y, z)),
  )
}

/** 朝向与目标不动，整块地形都在画面里（四边留 FIT_PADDING）的最近距离。 */
function fitDistance(camera: HeatCamera, width: number, height: number): number {
  const fits = (distance: number) =>
    terrainCorners({ ...camera, distance }, width, height).every(
      (point) =>
        point !== null &&
        point[0] >= FIT_PADDING &&
        point[0] <= width - FIT_PADDING &&
        point[1] >= FIT_PADDING &&
        point[1] <= height - FIT_PADDING,
    )
  let near = MIN_DISTANCE
  let far = MAX_DISTANCE
  if (fits(near)) return near
  for (let step = 0; step < FIT_STEPS; step += 1) {
    const middle = (near + far) / 2
    if (fits(middle)) far = middle
    else near = middle
  }
  return far
}

/**
 * 3D 里气泡半径从屏幕像素换成地面上的长度（规格 #58：按默认镜头下的比例）：默认镜头（交进来，按画面算的那个）下目标点处一个屏幕像素是地面上多长。
 * 这样默认镜头下气泡看着跟 2D 一样大，不随面板长宽比变；拉近拉远时跟着地形一起变大变小。
 */
export function bubbleScale(home: HeatCamera, width: number, height: number): number {
  return groundPerPixel(home, width, height)
}

/** 拖动转镜头：拖一整个画面高转一圈（OrbitControls 的 2π / 高）；往右拖镜头往左绕，往下拖镜头升高。 */
export function orbit(camera: HeatCamera, dx: number, dy: number, height: number): HeatCamera {
  if (height <= 0) return camera
  const turn = (2 * Math.PI) / height
  return { ...camera, yaw: camera.yaw - dx * turn, pitch: clamp(camera.pitch + dy * turn, MIN_PITCH, MAX_PITCH) }
}

/** 滚轮缩放：跟 2D 的滚轮同一个倍率，往下滚拉远。 */
export function dolly(camera: HeatCamera, deltaY: number): HeatCamera {
  return { ...camera, distance: clamp(camera.distance * wheelFactor(deltaY), MIN_DISTANCE, MAX_DISTANCE) }
}

/**
 * 右键拖动换成 2D 里的拖动：手底下的地形跟着手走。按镜头朝向把屏幕上的位移换到地面上（离目标那么远时一个屏幕像素是多少地面单位，
 * 纵向再按俯角拉长），返回 2D 里横向（时间）与竖直（价格）各拖了多少像素，交给 2D 的 panTime / panPrice。
 */
export function groundDrag(
  camera: HeatCamera,
  dx: number,
  dy: number,
  width: number,
  height: number,
): { time: number; price: number } {
  const perPixel = groundPerPixel(camera, width, height)
  // 屏幕往右在地面上是 (cos 偏航, −sin 偏航)；屏幕往上是离镜头远去，地面上是 (−sin 偏航, −cos 偏航)（x 是时间，z 是 −价格）。
  const along = dx * perPixel
  const away = (-dy * perPixel) / Math.max(Math.sin(camera.pitch), MIN_PAN_SINE)
  const x = along * Math.cos(camera.yaw) - away * Math.sin(camera.yaw)
  const z = -along * Math.sin(camera.yaw) - away * Math.cos(camera.yaw)
  // 地形往 +x 走 = 2D 里往右拖；往 +z 走（z 是 −价格）= 2D 里往下拖。
  return { time: x, price: z }
}
