// SPDX-License-Identifier: AGPL-3.0-only

// 参数地形的镜头：平行投影，远近一样大，两座山能直接比高矮。x 是第一个参数，z 是第二个，y 是净盈亏。

export type Camera = { yaw: number; pitch: number }
export type Land = { cols: number; rows: number; halfX: number; halfZ: number }
export type View = Camera & { width: number; height: number; scale: number }
export type Spot = { x: number; y: number }

/** 满高画多高。 */
export const RISE = 0.5
const SIDE = 56
const EDGE = 44

export const landOf = (cols: number, rows: number): Land => ({
  cols,
  rows,
  halfX: 1.25,
  halfZ: rows > 1 ? 1.1 : 0.12,
})

/** 满高以内照实画；特别高的往上压着画，还是看得出更高。 */
export function liftOf(net: number, reach: number): number {
  const size = Math.abs(net) / reach
  const shown = size <= 1 ? size : 1 + 0.45 * (1 - Math.exp(1 - size))
  return Math.sign(net) * shown * RISE
}

/** 转到哪个角度都整块放得下。 */
export function viewOf(camera: Camera, land: Land, width: number, height: number): View {
  const across = land.halfX * Math.abs(Math.cos(camera.yaw)) + land.halfZ * Math.abs(Math.sin(camera.yaw))
  const along = land.halfX * Math.abs(Math.sin(camera.yaw)) + land.halfZ * Math.abs(Math.cos(camera.yaw))
  const tall = along * Math.sin(camera.pitch) + RISE * 1.2 * Math.cos(camera.pitch)
  const scale = Math.max(1, Math.min((width / 2 - SIDE) / across, (height / 2 - EDGE) / tall))
  return { ...camera, width, height, scale }
}

export const groundOf = (land: Land, col: number, row: number) => ({
  x: land.cols > 1 ? (col / (land.cols - 1) - 0.5) * 2 * land.halfX : 0,
  z: land.rows > 1 ? (row / (land.rows - 1) - 0.5) * 2 * land.halfZ : 0,
})

export function projectOf(view: View, land: Land, col: number, row: number, lift: number): Spot {
  const { x, z } = groundOf(land, col, row)
  const side = x * Math.cos(view.yaw) - z * Math.sin(view.yaw)
  const near = x * Math.sin(view.yaw) + z * Math.cos(view.yaw)
  const up = lift * Math.cos(view.pitch) - near * Math.sin(view.pitch)
  return { x: view.width / 2 + side * view.scale, y: view.height / 2 - up * view.scale }
}

/** 一点的高度，格子之间按直线取。 */
export function sampleOf(lifts: ArrayLike<number>, { cols, rows }: Land, col: number, row: number): number {
  const c = Math.min(cols - 1, Math.floor(col))
  const r = Math.min(rows - 1, Math.floor(row))
  const right = Math.min(cols - 1, c + 1)
  const below = Math.min(rows - 1, r + 1)
  const near = lifts[r * cols + c]! * (1 - (col - c)) + lifts[r * cols + right]! * (col - c)
  const far = lifts[below * cols + c]! * (1 - (col - c)) + lifts[below * cols + right]! * (col - c)
  return near * (1 - (row - r)) + far * (row - r)
}

/** 鼠标底下是地形的哪一格：顺着视线从高往低找头一个碰到的地方。loose 是拖出边了停在边上。 */
export function pickOf(
  view: View,
  land: Land,
  lifts: ArrayLike<number>,
  at: Spot,
  loose: boolean,
): readonly [number, number] | null {
  const side = (at.x - view.width / 2) / view.scale
  const up = (view.height / 2 - at.y) / view.scale
  const cellAt = (lift: number) => {
    const near = (lift * Math.cos(view.pitch) - up) / Math.sin(view.pitch)
    const x = side * Math.cos(view.yaw) + near * Math.sin(view.yaw)
    const z = -side * Math.sin(view.yaw) + near * Math.cos(view.yaw)
    return [
      land.cols > 1 ? (x / land.halfX / 2 + 0.5) * (land.cols - 1) : 0,
      land.rows > 1 ? (z / land.halfZ / 2 + 0.5) * (land.rows - 1) : 0,
    ] as const
  }
  const round = ([col, row]: readonly [number, number]) =>
    [
      Math.min(land.cols - 1, Math.max(0, Math.round(col))),
      Math.min(land.rows - 1, Math.max(0, Math.round(row))),
    ] as const
  const top = RISE * 1.5
  for (let step = 0; step <= 900; step++) {
    const lift = top - (step / 900) * top * 2
    const [col, row] = cellAt(lift)
    if (col < -0.3 || row < -0.3 || col > land.cols - 0.7 || row > land.rows - 0.7) continue
    const inside = [Math.min(land.cols - 1, Math.max(0, col)), Math.min(land.rows - 1, Math.max(0, row))] as const
    if (sampleOf(lifts, land, ...inside) >= lift) return round(inside)
  }
  return loose ? round(cellAt(0)) : null
}
