// SPDX-License-Identifier: AGPL-3.0-only

// 参数地图的镜头：透视，绕着地图中心转。x 是第一个参数，越往右越大；z 是第二个，越往里越大；y 是净盈亏。

export type Camera = { yaw: number; pitch: number; dist: number }
export type Land = { cols: number; rows: number; halfX: number; halfZ: number }
export type View = Camera & { width: number; height: number; focal: number; drop: number }

/** 最低到最高画多高。 */
export const RISE = 0.78
/** 地图外面再铺多宽的裙边，往下沉进黑里。 */
export const SKIRT = 0.5
/** 上面那根尺占多高，地图往下让。 */
const TAPE = 116
export const NEAR = 0.4
export const FAR = 14
/** 默认 3D 镜头：亏的那头朝着人，赚的那头在后面抬起来。 */
export const REST_CAMERA: Camera = { yaw: -0.55, pitch: 0.62, dist: 4.7 }
/** 俯视镜头：近乎垂直向下看，被山挡住的深坑一览无余。 */
export const TOP_CAMERA: Camera = { yaw: 0, pitch: 1.55, dist: 6.3 }

export const landOf = (cols: number, rows: number): Land => ({
  cols,
  rows,
  halfX: 1.35,
  halfZ: rows > 1 ? 1.15 : 0.16,
})

/** 焦距按画面定：横着竖着都放得下整片地。 */
export function viewOf(camera: Camera, width: number, height: number): View {
  const free = Math.max(80, height - TAPE)
  return { ...camera, width, height, focal: Math.min(free * 1.9, width * 1.1), drop: TAPE / 2 + free * 0.05 }
}

export const groundOf = (land: Land, col: number, row: number) => ({
  x: land.cols > 1 ? (col / (land.cols - 1) - 0.5) * 2 * land.halfX : 0,
  z: land.rows > 1 ? (0.5 - row / (land.rows - 1)) * 2 * land.halfZ : 0,
})

export function projectOf(view: View, x: number, y: number, z: number) {
  const side = x * Math.cos(view.yaw) - z * Math.sin(view.yaw)
  const near = x * Math.sin(view.yaw) + z * Math.cos(view.yaw)
  const up = y * Math.cos(view.pitch) - near * Math.sin(view.pitch)
  const depth = view.dist - near * Math.cos(view.pitch) - y * Math.sin(view.pitch)
  return {
    x: view.width / 2 + (side * view.focal) / depth,
    y: view.height / 2 + view.drop - (up * view.focal) / depth,
    depth,
  }
}

/** 鼠标底下是哪一组：离得近的几格里挑最靠前的。loose 是已经拖着了，出了边也跟最近的。 */
export function pickOf(
  view: View,
  land: Land,
  reliefs: ArrayLike<number>,
  at: { x: number; y: number },
  loose: boolean,
): readonly [number, number] | null {
  let found: readonly [number, number] | null = null
  let best = Infinity
  for (let row = 0; row < land.rows; row++)
    for (let col = 0; col < land.cols; col++) {
      const { x, z } = groundOf(land, col, row)
      const spot = projectOf(view, x, reliefs[row * land.cols + col]! * RISE, z)
      const away = Math.hypot(spot.x - at.x, spot.y - at.y)
      if (!loose && away > 22) continue
      const score = loose ? away : away + spot.depth * 14
      if (score >= best) continue
      best = score
      found = [col, row]
    }
  return found
}

export function sampleOf(values: ArrayLike<number>, { cols, rows }: Land, col: number, row: number): number {
  const c = Math.min(cols - 1, Math.max(0, Math.floor(col)))
  const r = Math.min(rows - 1, Math.max(0, Math.floor(row)))
  const right = Math.min(cols - 1, c + 1)
  const below = Math.min(rows - 1, r + 1)
  const near = values[r * cols + c]! * (1 - (col - c)) + values[r * cols + right]! * (col - c)
  const far = values[below * cols + c]! * (1 - (col - c)) + values[below * cols + right]! * (col - c)
  return near * (1 - (row - r)) + far * (row - r)
}
