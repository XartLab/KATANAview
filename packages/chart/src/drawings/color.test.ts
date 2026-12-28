// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { applyOpacity, hexToRgb, parseColor, textOnColor } from './color'

describe('画图颜色工具数值边界与简写兼容', () => {
  it('parseColor 对浮点与越界 rgb 通道四舍五入并夹紧在 0..255，透明度夹紧在 0..100', () => {
    expect(parseColor('rgba(255.4, 0.4, 127.6, 0.5)')).toEqual({ hex: '#FF0080', opacity: 50 })
    expect(parseColor('rgba(300, 128, 0, 1.5)')).toEqual({ hex: '#FF8000', opacity: 100 })
    expect(parseColor('#2962ff')).toEqual({ hex: '#2962FF', opacity: 100 })
  })

  it('applyOpacity 把透明度夹紧在 0..100', () => {
    expect(applyOpacity('#FF0000', 100)).toBe('#FF0000')
    expect(applyOpacity('#FF0000', 120)).toBe('#FF0000')
    expect(applyOpacity('#FF0000', -10)).toBe('rgba(255, 0, 0, 0.00)')
    expect(applyOpacity('#089981', 25)).toBe('rgba(8, 153, 129, 0.25)')
    expect(hexToRgb('#0f8')).toEqual([0, 255, 136])
  })

  it('textOnColor 正确识别 3 位十六进制简写与浮点 rgb 背景色', () => {
    expect(textOnColor('#fff')).toBe('#000000')
    expect(textOnColor('#000')).toBe('#ffffff')
    expect(textOnColor('#ffffff')).toBe('#000000')
    expect(textOnColor('#141311')).toBe('#ffffff')
    expect(textOnColor('rgba(255.2, 255.1, 255.0, 0.9)')).toBe('#000000')
  })
})
