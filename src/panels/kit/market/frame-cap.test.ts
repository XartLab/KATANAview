// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { cappedFrames } from './frame-cap'

/** 按 hz 出帧的假屏幕：一直要帧，出 1 秒的帧（hz 个），数一共画了几帧。 */
function framesPerSecond(hz: number, cap = 0) {
  let queued: ((time: number) => void) | null = null
  const frame = cappedFrames(
    (callback) => {
      queued = callback
    },
    () => cap,
  )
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
  it('跟随屏幕时每帧都画', () => {
    for (const hz of [60, 144, 360, 500, 1000]) expect(framesPerSecond(hz)).toBe(hz)
  })

  it('设了上限：屏幕比它快时不超过上限', () => {
    expect(framesPerSecond(60, 120)).toBe(60)
    expect(framesPerSecond(240, 120)).toBe(120)
    expect(framesPerSecond(360, 240)).toBeLessThanOrEqual(240)
    expect(framesPerSecond(144, 60)).toBeLessThanOrEqual(60)
  })
})
