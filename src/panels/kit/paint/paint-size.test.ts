// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { paintSize } from './paint-size'

/** 宿主按 CSS 尺寸 × 缩放取整开位图（paint-host 的 sizeCanvas）。 */
const bitmap = (size: { width: number; height: number; ratio: number }) => [
  Math.round(size.width * size.ratio),
  Math.round(size.height * size.ratio),
]

describe('交给 Worker 的画布尺寸', () => {
  it('175% 缩放：位图跟浏览器报的物理像素一样大，不按 CSS × 缩放取整（那样会多一个像素、整块被拉伸）', () => {
    // 503.59 × 1.75 = 881.28，取整 881；浏览器按边缘对齐报 880（例）。
    const size = paintSize({ width: 503.59, height: 400.4 }, 1.75, { width: 880, height: 701 })
    expect(bitmap(size)).toEqual([880, 701])
    expect(size.width).toBeCloseTo(880 / 1.75)
  })

  it('浏览器不报物理像素时按 CSS × 缩放取整；报的跟它差得多（模拟缩放时按 1 倍报）就不信', () => {
    expect(bitmap(paintSize({ width: 503.59, height: 400 }, 1.75))).toEqual([881, 700])
    expect(bitmap(paintSize({ width: 503.59, height: 400 }, 1.75, { width: 504, height: 400 }))).toEqual([881, 700])
  })
})
