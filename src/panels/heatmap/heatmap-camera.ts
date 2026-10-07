import { groundPerPixel, type HeatCamera } from '@katanaview/chart/gpu'
import { clamp, wheelFactor } from './heatmap-viewport'

// 热力图 3D 模式的镜头（规格 #58、#60）。操作照 three.js 的轨道镜头（OrbitControls）约定：拖动旋转、滚轮缩放、右键拖动平移，
// 双击复位并回到实时。镜头绕地面上的目标点转；目标点按画面算，地面跟着时间走，所以跟随实时时镜头自然跟着最新时刻。
// 右键拖动不挪目标点，而是照 2D 的拖动挪看的那一段时间与价格（离开跟随实时的规矩跟 2D 一样，见画家）。
// 只给画图 Worker 用：这里引了图表包 /gpu 的值，主线程引它会把 three.js 带进主线程的包。

/** 默认从右前上方斜看「现在」：偏航约 30°（正的往右转，镜头在右前方）、俯角约 35°，目标在「现在」左边一点，整块地面都在画面里。 */
export const DEFAULT_CAMERA: HeatCamera = { yaw: 0.52, pitch: 0.61, distance: 1.3, target: { x: 0.62, z: 0.5 } }

/** 俯角的上下限（弧度）：不贴地、也不到正上方（正上方时「朝上」没有定义）。 */
export const MIN_PITCH = 0.05
export const MAX_PITCH = 1.45
/** 离目标多远的上下限（画面对角线的倍数）。 */
export const MIN_DISTANCE = 0.4
export const MAX_DISTANCE = 3

/** 右键拖动时纵向位移按俯角拉长，俯角很低时拉得太长：sin(俯角) 最小按这个算（约 14.5°）。 */
const MIN_PAN_SINE = 0.25

/**
 * 3D 里气泡半径从屏幕像素换成地面上的长度（规格 #58：按默认镜头下的比例）：默认镜头下目标点处一个屏幕像素是地面上多长。
 * 这样默认镜头下气泡看着跟 2D 一样大，不随面板长宽比变；拉近拉远时跟着地形一起变大变小。
 */
export function bubbleScale(width: number, height: number): number {
  return groundPerPixel(DEFAULT_CAMERA, width, height)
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
export function groundDrag(camera: HeatCamera, dx: number, dy: number, width: number, height: number): { time: number; price: number } {
  const perPixel = groundPerPixel(camera, width, height)
  // 屏幕往右在地面上是 (cos 偏航, −sin 偏航)；屏幕往上是离镜头远去，地面上是 (−sin 偏航, −cos 偏航)（x 是时间，z 是 −价格）。
  const along = dx * perPixel
  const away = (-dy * perPixel) / Math.max(Math.sin(camera.pitch), MIN_PAN_SINE)
  const x = along * Math.cos(camera.yaw) - away * Math.sin(camera.yaw)
  const z = -along * Math.sin(camera.yaw) - away * Math.cos(camera.yaw)
  // 地形往 +x 走 = 2D 里往右拖；往 +z 走（z 是 −价格）= 2D 里往下拖。
  return { time: x, price: z }
}
