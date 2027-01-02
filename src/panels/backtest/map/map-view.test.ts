// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { groundOf, landOf, pickOf, projectOf, REST_CAMERA, RISE, sampleOf, TOP_CAMERA, viewOf } from './map-view'

const land = landOf(9, 7)
const flat = new Float32Array(63).fill(0.4)
const view = viewOf({ yaw: -0.55, pitch: 0.62, dist: 4.7 }, 900, 600)
const spotOf = (col: number, row: number) => {
  const { x, z } = groundOf(land, col, row)
  return projectOf(view, x, 0.4 * RISE, z)
}

describe('参数地图的镜头', () => {
  it('点在哪一格就取哪一格', () => {
    for (const [col, row] of [
      [0, 0],
      [4, 3],
      [8, 6],
    ] as const)
      expect(pickOf(view, land, flat, spotOf(col, row), false)).toEqual([col, row])
  })

  it('没按住时空地不算；按住了拖出边也跟最近的', () => {
    expect(pickOf(view, land, flat, { x: 2, y: 2 }, false)).toBeNull()
    expect(pickOf(view, land, flat, { x: 2, y: 2 }, true)).not.toBeNull()
  })

  it('第一个参数越大越靠右，第二个越大越靠里', () => {
    expect(spotOf(8, 3).x).toBeGreaterThan(spotOf(0, 3).x)
    expect(spotOf(4, 6).depth).toBeGreaterThan(spotOf(4, 0).depth)
  })

  it('整片地都在画面里', () => {
    for (const [col, row] of [
      [0, 0],
      [8, 0],
      [0, 6],
      [8, 6],
    ] as const) {
      const at = spotOf(col, row)
      expect(at.x).toBeGreaterThan(0)
      expect(at.x).toBeLessThan(900)
      expect(at.y).toBeGreaterThan(0)
      expect(at.y).toBeLessThan(600)
    }
  })

  it('格子之间按直线插', () => {
    expect(sampleOf([0, 2, 4, 6], landOf(2, 2), 0.5, 0.5)).toBe(3)
  })

  it('俯视镜头下整片地都在画面里，且每个角落都点得中', () => {
    const top = viewOf(TOP_CAMERA, 900, 600)
    expect(REST_CAMERA.pitch).toBeLessThan(1)
    expect(TOP_CAMERA.pitch).toBeGreaterThan(1.5)
    for (const [col, row] of [
      [0, 0],
      [8, 0],
      [0, 6],
      [8, 6],
    ] as const) {
      const { x, z } = groundOf(land, col, row)
      const at = projectOf(top, x, 0.4 * RISE, z)
      expect(at.x).toBeGreaterThan(0)
      expect(at.x).toBeLessThan(900)
      expect(at.y).toBeGreaterThan(0)
      expect(at.y).toBeLessThan(600)
      expect(pickOf(top, land, flat, at, false)).toEqual([col, row])
    }
  })
})
