// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { MAX_FPS, cappedFrames } from './frame-cap'

/** 按 hz 出帧的假屏幕：一直要帧，出 1 秒的帧（hz 个），数一共画了几帧。 */
function framesPerSecond(hz: number) {
  let queued: ((time: number) => void) | null = null
  const frame = cappedFrames((callback) => {
    queued = callback
  })
  let drawn = 0
  const want = () =>
    frame(() => {
      drawn += 1
      want()
    })
  want()
  for (let k = 1; k <= hz; k += 1) {
    const callback = queued!
    queued = null
    callback((k * 1000) / hz)
  }
  return drawn
}

describe('画图 Worker 的帧率', () => {
  it('跟着屏幕刷新走：60、144、240Hz 的屏每帧都画，不锁在 60', () => {
    expect(framesPerSecond(60)).toBe(60)
    expect(framesPerSecond(144)).toBe(144)
    expect(framesPerSecond(240)).toBe(240)
  })

  it(`屏幕比 ${MAX_FPS}Hz 还快时不超过 ${MAX_FPS} 帧`, () => {
    expect(framesPerSecond(360)).toBeLessThanOrEqual(MAX_FPS)
    expect(framesPerSecond(480)).toBe(240)
  })
})
