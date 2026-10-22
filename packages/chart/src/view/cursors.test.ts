// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { DEFAULT_COLORS } from '../model/types'
import { dotCursor, paneCursor } from './cursors'

describe('绘图区的鼠标指针', () => {
  it('十字线是十字指针，箭头是系统箭头，圆点是一张图片指针', () => {
    expect(paneCursor('normal', DEFAULT_COLORS)).toBe('crosshair')
    expect(paneCursor('hidden', DEFAULT_COLORS)).toBe('default')
    expect(paneCursor('dot', DEFAULT_COLORS)).toMatch(/^url\("data:image\/svg\+xml,[^"]+"\) 5 5, default$/)
  })

  it('圆点的图片是个居中的圆，颜色取十字线价格标签的字与底，换颜色就换图片', () => {
    const colors = { crosshairLabel: '#102030', crosshairLabelText: '#a0b0c0' }
    const svg = decodeURIComponent(
      dotCursor(colors)
        .replace(/^url\("data:image\/svg\+xml,/, '')
        .replace(/"\).*$/, ''),
    )
    expect(svg).toContain('<circle cx="5.5" cy="5.5" r="3.5"')
    expect(svg).toContain('fill="#a0b0c0"')
    expect(svg).toContain('stroke="#102030"')
    expect(svg).toContain('width="11" height="11"')
    expect(dotCursor({ crosshairLabel: '#000000', crosshairLabelText: '#ffffff' })).not.toBe(dotCursor(colors))
    // 同样的颜色拿到的是同一个值（缓存）。
    expect(dotCursor(colors)).toBe(dotCursor({ ...colors }))
  })

  it('颜色里带引号、尖括号时不会破坏图片', () => {
    const svg = decodeURIComponent(
      dotCursor({ crosshairLabel: 'red"/><script>', crosshairLabelText: '#fff' })
        .replace(/^url\("data:image\/svg\+xml,/, '')
        .replace(/"\).*$/, ''),
    )
    expect(svg).not.toContain('<script>')
    expect(svg).toContain('&quot;')
  })
})
