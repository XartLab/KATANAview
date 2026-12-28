// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { hexToHsv, hsvToHex } from './color-hsv'

describe('HSV 与十六进制互转', () => {
  it('三原色与灰', () => {
    expect(hexToHsv('#FF0000')).toEqual({ h: 0, s: 1, v: 1 })
    expect(hexToHsv('#00FF00').h).toBe(120)
    expect(hexToHsv('#0000FF').h).toBe(240)
    expect(hexToHsv('#808080')).toMatchObject({ h: 0, s: 0 })
    expect(hexToHsv('#000000')).toEqual({ h: 0, s: 0, v: 0 })
  })

  it('转过去再转回来是原色（调色板里的几个）', () => {
    for (const hex of ['#F23645', '#2962FF', '#089981', '#FFEB3B', '#9C27B0', '#FFFFFF'])
      expect(hsvToHex(...(Object.values(hexToHsv(hex)) as [number, number, number]))).toBe(hex)
  })

  it('色相 360 度回到红', () => {
    expect(hsvToHex(0, 1, 1)).toBe('#FF0000')
    expect(hsvToHex(359.9, 1, 1)).toBe('#FF0000')
    expect(hsvToHex(300, 1, 1)).toBe('#FF00FF')
  })

  it('越界色相与饱和度/明度归一化夹紧，始终输出合法 6 位十六进制', () => {
    expect(hsvToHex(-60, 1, 1)).toBe('#FF00FF')
    expect(hsvToHex(400, 1, 1)).toBe(hsvToHex(40, 1, 1))
    expect(hsvToHex(120, 1.5, 1)).toBe('#00FF00')
    expect(hsvToHex(0, 1, 1.5)).toBe('#FF0000')
    expect(hsvToHex(200, -0.2, 1)).toBe('#FFFFFF')
    expect(hsvToHex(Number.NaN, Number.NaN, Number.NaN)).toBe('#000000')
  })
})
