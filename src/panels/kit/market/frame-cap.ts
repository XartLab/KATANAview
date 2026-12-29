// SPDX-License-Identifier: AGPL-3.0-only
import type { FrameSource } from '../paint/paint-scheduler'

/**
 * 按屏幕刷新出帧（requestAnimationFrame 带的帧时间）。cap 是「设置 › 渲染」里的帧率上限，0 是跟随屏幕（默认，每帧都画，不设上限）；
 * 屏幕比上限快时跳过离上一帧太近的那一帧，留半毫秒给帧时间的抖动。cap 每帧读一次，改了设置马上生效。
 */
export function cappedFrames(
  raf: (callback: (time: number) => void) => unknown,
  cap: () => number = () => 0,
): FrameSource {
  let last = -Infinity
  return (callback) => {
    const tick = (time: number) => {
      const fps = cap()
      if (fps > 0 && time - last < 1000 / fps - 0.5) {
        raf(tick)
        return
      }
      last = time
      callback()
    }
    raf(tick)
  }
}
