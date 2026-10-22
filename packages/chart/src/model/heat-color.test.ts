// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { HEAT_LUT_SIZE, heatColor, heatLut, heatPosition, paletteColor, type HeatStop } from './heat-color'

// ATAS Web 第 1 套色板（2026-10-07 从它设置面板的色板条取色）的头尾与中间三个色标。
const STOPS: HeatStop[] = [
  [0, '#18272e'],
  [0.5, '#48a9d5'],
  [0.69, '#f5f57c'],
  [0.99, '#a30700'],
  [1, '#a30700'],
]

describe('热力配色', () => {
  it('色标之间按 sRGB 线性插值，两头之外取端点', () => {
    expect(paletteColor(STOPS, 0)).toEqual([0x18, 0x27, 0x2e])
    expect(paletteColor(STOPS, 0.5)).toEqual([0x48, 0xa9, 0xd5])
    expect(paletteColor(STOPS, 0.25)).toEqual([
      Math.round((0x18 + 0x48) / 2),
      Math.round((0x27 + 0xa9) / 2),
      Math.round((0x2e + 0xd5) / 2),
    ])
    expect(paletteColor(STOPS, -1)).toEqual([0x18, 0x27, 0x2e])
    expect(paletteColor(STOPS, 2)).toEqual([0xa3, 0x07, 0x00])
  })

  it('已知挂单量：下限以下不画，上限以上取最热端，中间线性', () => {
    // 下限 20、上限 100（相当于可见格子的第 20、第 98 百分位）。
    expect(heatColor(0, 20, 100, STOPS)).toBeNull()
    expect(heatColor(19.9, 20, 100, STOPS)).toBeNull()
    expect(heatColor(20, 20, 100, STOPS)).toEqual([0x18, 0x27, 0x2e])
    expect(heatColor(60, 20, 100, STOPS)).toEqual([0x48, 0xa9, 0xd5])
    expect(heatColor(100, 20, 100, STOPS)).toEqual([0xa3, 0x07, 0x00])
    expect(heatColor(5000, 20, 100, STOPS)).toEqual([0xa3, 0x07, 0x00])
    expect(heatPosition(40, 20, 100)).toBeCloseTo(0.25)
  })

  it('上下限相等时，到了就是最热端', () => {
    expect(heatPosition(5, 5, 5)).toBe(1)
    expect(heatPosition(4, 5, 5)).toBeNull()
  })

  it('颜色表 256 档，两头是色板两端；反转时倒过来', () => {
    const lut = heatLut(STOPS)
    expect(lut).toHaveLength(HEAT_LUT_SIZE * 4)
    expect(Array.from(lut.slice(0, 4))).toEqual([0x18, 0x27, 0x2e, 255])
    expect(Array.from(lut.slice(-4))).toEqual([0xa3, 0x07, 0x00, 255])
    const inverted = heatLut(STOPS, true)
    expect(Array.from(inverted.slice(0, 4))).toEqual([0xa3, 0x07, 0x00, 255])
  })
})
