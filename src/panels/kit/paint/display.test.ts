// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it } from 'vite-plus/test'
import { setDisplay, snapY, textOrigin } from './display'

const g = { measureText: () => ({ width: 10.3 }) }

describe('画布文字对齐整像素', () => {
  afterEach(() => setDisplay({ type: 'display', frameCap: 0, snapText: true }))

  it('右对齐、居中换成左对齐，起点落在整设备像素上', () => {
    for (const align of ['right', 'center', 'left'] as const) {
      const origin = textOrigin(g, '1.0', 100.2, align, 1.25)
      expect(origin.align).toBe('left')
      expect(Math.abs(origin.x * 1.25 - Math.round(origin.x * 1.25))).toBeLessThan(1e-9)
    }
    expect(snapY(7.7, 1.25)).toBe(8)
  })

  it('关了设置原样画', () => {
    setDisplay({ type: 'display', frameCap: 0, snapText: false })
    expect(textOrigin(g, '1.0', 100.2, 'right', 1.25)).toEqual({ x: 100.2, align: 'right' })
    expect(snapY(7.7, 1.25)).toBe(7.7)
  })
})
