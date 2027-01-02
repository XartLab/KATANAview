// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { landOf, liftOf, pickOf, projectOf, RISE, viewOf } from './terrain-view'

const land = landOf(21, 15)
const flat = new Float64Array(21 * 15)

describe('地形的镜头', () => {
  it('画到哪就点得到哪，转了角度也一样', () => {
    for (const yaw of [-2.4, -0.6, 0.5, 1.4, 3])
      for (const [col, row] of [
        [0, 0],
        [10, 7],
        [20, 14],
        [3, 12],
      ] as const) {
        const view = viewOf({ yaw, pitch: 0.65 }, land, 900, 420)
        expect(pickOf(view, land, flat, projectOf(view, land, col, row, 0), false)).toEqual([col, row])
      }
  })

  it('点山顶选到山顶，不是山后面的平地', () => {
    const lifts = Float64Array.from(flat)
    lifts[7 * 21 + 10] = RISE
    const view = viewOf({ yaw: 0.5, pitch: 0.65 }, land, 900, 420)
    const top = projectOf(view, land, 10, 7, RISE * 0.97)
    expect(pickOf(view, land, lifts, top, false)).toEqual([10, 7])
    expect(pickOf(view, land, flat, top, false)).not.toEqual([10, 7])
  })

  it('点在外面不算；拖出去停在边上', () => {
    const view = viewOf({ yaw: 0.5, pitch: 0.65 }, land, 900, 420)
    expect(pickOf(view, land, flat, { x: 2, y: 2 }, false)).toBeNull()
    const [col, row] = pickOf(view, land, flat, { x: 2, y: 200 }, true)!
    expect(col === 0 || row === 14).toBe(true)
  })

  it('再高也压在画面里，次序不乱', () => {
    expect(liftOf(50, 100)).toBeCloseTo(RISE / 2)
    expect(liftOf(400, 100)).toBeGreaterThan(liftOf(150, 100))
    expect(liftOf(1e9, 100)).toBeLessThan(RISE * 1.5)
    expect(liftOf(-50, 100)).toBeCloseTo(-RISE / 2)
  })

  it('只有一个参数时是一条', () => {
    const strip = landOf(21, 1)
    const view = viewOf({ yaw: 0.5, pitch: 0.65 }, strip, 900, 420)
    expect(pickOf(view, strip, new Float64Array(21), projectOf(view, strip, 8, 0, 0), false)).toEqual([8, 0])
  })
})
