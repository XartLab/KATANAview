// SPDX-License-Identifier: AGPL-3.0-only
// 滚轮与触控板，照 OpenMarket 的 onMouseScroll（2026-10-06 读自其源码）：
// - 有横向增量、竖向不到 5px：触控板双指横滑（或 Shift + 滚轮），平移；
// - 带 ctrlKey 但并没按着 Ctrl：触控板捏合（浏览器把捏合报成 Ctrl + 滚轮），缩放更灵敏、每次不封顶；
// - 其余是鼠标滚轮或触控板竖滑：缩放，Windows 上增量乘 3，单次幅度封顶 10%；
// - 滚轮模式选了 scroll（照 ATAS X 的 Mouse wheel: Scroll）时，鼠标滚轮 / 竖滑平移（往下滚去更新的），按住 Ctrl 才缩放；捏合不受影响；
// - 特别大的增量（> 500）压成 200 + ln，免得一下缩没了；
// - 触控板惯性尾巴的亚像素增量先攒着，攒够 1 再算；隔 150ms 没新增量、或换了方向就重攒。

import type { WheelMode } from '../model/types'

export const WHEEL = {
  line: 16,
  panMaxDy: 5,
  pinchScale: 25,
  pinchRate: 0.001,
  wheelRate: 2e-4,
  wheelCap: 0.1,
  windowsScale: 3,
  huge: 500,
  residueMs: 150,
} as const

export type WheelInput = { deltaX: number; deltaY: number; deltaMode: number; ctrlKey: boolean }
/** zoom：每根间距乘以 factor（> 1 放大）。 */
export type WheelAction = { kind: 'pan'; dx: number } | { kind: 'zoom'; factor: number } | { kind: 'none' }

/** 行、页模式换成像素。 */
export const wheelPixels = (delta: number, mode: number, page: number) =>
  mode === 1 ? delta * WHEEL.line : mode === 2 ? delta * page : delta

/** 特别大的增量压一压。 */
export const tameWheel = (delta: number) =>
  Math.abs(delta) > WHEEL.huge ? (200 + Math.log(Math.abs(delta))) * Math.sign(delta) : delta

/** 同向累加，换向重来。 */
const accumulate = (sum: number, delta: number) =>
  delta === 0 ? sum : sum !== 0 && delta > 0 !== sum > 0 ? delta : sum + delta

/** 亚像素增量的蓄水池。 */
export class WheelResidue {
  private x = 0
  private y = 0
  private last = -Infinity

  /** 返回这次该处理的增量；还在攒就返回 null。 */
  gate(dx: number, dy: number, now: number, pinch: boolean): { dx: number; dy: number } | null {
    if (pinch || Math.abs(dx) >= 1 || Math.abs(dy) >= 1) {
      this.x = 0
      this.y = 0
      return { dx, dy }
    }
    if (dx === 0 && dy === 0) return null
    if (now - this.last > WHEEL.residueMs) {
      this.x = 0
      this.y = 0
    }
    this.last = now
    this.x = accumulate(this.x, dx)
    this.y = accumulate(this.y, dy)
    if (Math.abs(this.x) < 1 && Math.abs(this.y) < 1) return null
    const out = { dx: this.x, dy: this.y }
    this.x = 0
    this.y = 0
    return out
  }
}

/** 一次滚轮事件该做什么。ctrlHeld：真按着 Ctrl 键（区分捏合）；windows：Windows 系统；page：一页多少像素。 */
export function wheelAction(
  event: WheelInput,
  context: {
    ctrlHeld: boolean
    windows: boolean
    page: number
    now: number
    residue: WheelResidue
    mode?: WheelMode
  },
): WheelAction {
  const pinch = event.ctrlKey && !context.ctrlHeld
  const gated = context.residue.gate(
    wheelPixels(event.deltaX, event.deltaMode, context.page),
    wheelPixels(event.deltaY, event.deltaMode, context.page),
    context.now,
    pinch,
  )
  if (!gated) return { kind: 'none' }
  const { dx, dy } = gated
  if (dx !== 0 && Math.abs(dy) < WHEEL.panMaxDy && !pinch) return { kind: 'pan', dx }
  if (dy === 0) return { kind: 'none' }
  if (context.mode === 'scroll' && !pinch && !context.ctrlHeld) return { kind: 'pan', dx: tameWheel(dy) }
  const amount = pinch
    ? tameWheel(WHEEL.pinchScale * event.deltaY) * WHEEL.pinchRate
    : Math.max(
        -WHEEL.wheelCap,
        Math.min(WHEEL.wheelCap, (context.windows ? WHEEL.windowsScale * dy : tameWheel(dy)) * WHEEL.wheelRate),
      )
  return { kind: 'zoom', factor: Math.exp(-amount) }
}
