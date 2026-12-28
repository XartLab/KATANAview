// SPDX-License-Identifier: AGPL-3.0-only
import type { FrameSource } from '../paint/paint-scheduler'

/** 画图 Worker 的最高帧率（用户 2026-10-07 定：不锁 60，最高 240）。 */
export const MAX_FPS = 240

/**
 * 按屏幕刷新出帧（requestAnimationFrame 带的帧时间），屏幕比 maxFps 还快时跳过离上一帧太近的那一帧。
 * 60、144、240Hz 的屏每帧都画；留半毫秒给帧时间的抖动。
 */
export function cappedFrames(raf: (callback: (time: number) => void) => unknown, maxFps = MAX_FPS): FrameSource {
  const gap = 1000 / maxFps - 0.5
  let last = -Infinity
  return (callback) => {
    const tick = (time: number) => {
      if (time - last < gap) {
        raf(tick)
        return
      }
      last = time
      callback()
    }
    raf(tick)
  }
}
