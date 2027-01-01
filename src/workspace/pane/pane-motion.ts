// SPDX-License-Identifier: AGPL-3.0-only
import { animate, type AnimationPlaybackControls } from 'motion/react'
import { gentle } from '../../styles/motion'

export type Box = { left: number; top: number; width: number; height: number }
export type TransformOriginMode = 'top-left' | 'center'
export type SwitchMotion = { x: number; opacity: number }

// 切工作区进场位移与透明度起点（待定，无实测，#2806）：起步 16 px、每跨一格加 8 px、上限 48 px，透明度从 0.6 起。
const WORKSPACE_SWITCH_BASE_PX = 16
const WORKSPACE_SWITCH_STEP_PX = 8
const WORKSPACE_SWITCH_MAX_PX = 48
const WORKSPACE_SWITCH_START_OPACITY = 0.6

type ParsedTransform = { sx: number; sy: number; tx: number; ty: number }

function parseTransform(transform: string): ParsedTransform | null {
  if (!transform || transform === 'none') return null
  const m2d = /^matrix\(([^)]+)\)$/.exec(transform.trim())
  if (m2d) {
    const parts = m2d[1]!.split(',').map((value) => Number(value.trim()))
    if (parts.length !== 6 || parts.some((value) => !Number.isFinite(value))) return null
    const [a, b, c, d, tx, ty] = parts as [number, number, number, number, number, number]
    return { sx: Math.hypot(a, b), sy: Math.hypot(c, d), tx, ty }
  }
  const m3d = /^matrix3d\(([^)]+)\)$/.exec(transform.trim())
  if (m3d) {
    const parts = m3d[1]!.split(',').map((value) => Number(value.trim()))
    if (parts.length !== 16 || parts.some((value) => !Number.isFinite(value))) return null
    const sx = Math.hypot(parts[0]!, parts[1]!, parts[2]!)
    const sy = Math.hypot(parts[4]!, parts[5]!, parts[6]!)
    return { sx, sy, tx: parts[12]!, ty: parts[13]! }
  }
  return null
}

/** 按当前计算样式里的 transform 与原排好后的布局框，算出打断那一刻格子在屏幕上的真实位置与尺寸。 */
export function visualBoxFromTransform(settled: Box, transform: string, origin: TransformOriginMode): Box {
  const parsed = parseTransform(transform)
  if (!parsed) return settled
  const width = settled.width * parsed.sx
  const height = settled.height * parsed.sy
  if (width <= 0 || height <= 0) return settled
  if (origin === 'center') {
    return {
      left: settled.left + parsed.tx + (settled.width - width) / 2,
      top: settled.top + parsed.ty + (settled.height - height) / 2,
      width,
      height,
    }
  }
  return { left: settled.left + parsed.tx, top: settled.top + parsed.ty, width, height }
}

/** 读取切工作区画布此刻的水平位移与透明度；已落稳时返回 null。 */
export function readSwitchMotion(element: HTMLElement): SwitchMotion | null {
  const style = getComputedStyle(element)
  const parsed = parseTransform(style.transform)
  const x = parsed?.tx ?? 0
  const rawOpacity = Number.parseFloat(style.opacity)
  const opacity = Number.isFinite(rawOpacity) ? Math.min(1, Math.max(0, rawOpacity)) : 1
  if (Math.abs(x) < 0.5 && opacity >= 0.995) return null
  return { x, opacity }
}

/** 切工作区进场动画：若上一次切屏还没落稳，从此刻的位移与透明度接着滑，不跳回起点；旧收尾回调不清掉新动画的样式。 */
export function runWorkspaceSwitch(
  canvas: HTMLElement,
  delta: number,
  active: { current: AnimationPlaybackControls | null },
  carried: SwitchMotion | null = null,
): AnimationPlaybackControls | null {
  if (delta === 0) return null
  let live = carried
  if (active.current) {
    live = readSwitchMotion(canvas) ?? live
    active.current.cancel()
    active.current = null
  }
  const span = WORKSPACE_SWITCH_BASE_PX + Math.abs(delta) * WORKSPACE_SWITCH_STEP_PX
  const distance = Math.min(WORKSPACE_SWITCH_MAX_PX, span) * Math.sign(delta)
  const fromX = live ? live.x : distance
  const fromOpacity = live ? live.opacity : WORKSPACE_SWITCH_START_OPACITY
  const controls = animate(canvas, { x: [fromX, 0], opacity: [fromOpacity, 1] }, gentle)
  active.current = controls
  void controls.then(() => {
    if (active.current !== controls) return
    active.current = null
    canvas.style.transform = ''
    canvas.style.opacity = ''
  })
  return controls
}
