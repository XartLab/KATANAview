// SPDX-License-Identifier: AGPL-3.0-only

import { describe, expect, it } from 'vite-plus/test'
import { rgbaOf } from './color'

describe('rgbaOf', () => {
  // 浏览器画的时候会把超范围的通道夹回来；这里不夹，按通道算的对比度就跟实画的对不上。
  it.each([
    ['rgb(510 510 510)', [255, 255, 255, 1]],
    ['rgb(200% 200% 200%)', [255, 255, 255, 1]],
    ['rgb(-20, 0, 300)', [0, 0, 255, 1]],
    ['rgb(0 0 0 / -100%)', [0, 0, 0, 0]],
    ['rgba(0, 0, 0, 3)', [0, 0, 0, 1]],
    ['rgb(12 34 56 / 50%)', [12, 34, 56, 0.5]],
  ])('%s 夹到浏览器实际画的范围', (color, channels) => {
    expect(rgbaOf(color)).toEqual(channels)
  })
})
