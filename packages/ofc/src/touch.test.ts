// touch.test.ts —— Phase 1.5 触控纯函数单测（vitest environment=node，无 DOM，正好测纯几何/换算）。

import { describe, expect, it } from 'vitest'
import { clampPan, pixelDeltaToBars, pinchFactor, pointerDistance, pointerMidpoint } from './touch'

describe('pointerDistance', () => {
  it('两指欧氏距离', () => {
    expect(pointerDistance({ x: 0, y: 0 }, { x: 3, y: 4 })).toBe(5)
    expect(pointerDistance({ x: 10, y: 10 }, { x: 10, y: 10 })).toBe(0)
  })

  it('缺任一指针或坐标非法 → null（手势未成形）', () => {
    expect(pointerDistance(null, { x: 1, y: 1 })).toBeNull()
    expect(pointerDistance(undefined, undefined)).toBeNull()
    expect(pointerDistance({ x: NaN, y: 0 }, { x: 1, y: 1 })).toBeNull()
  })
})

describe('pointerMidpoint', () => {
  it('双指中点', () => {
    expect(pointerMidpoint({ x: 0, y: 0 }, { x: 100, y: 20 })).toEqual({ x: 50, y: 10 })
  })

  it('缺任一指针 → null', () => {
    expect(pointerMidpoint(null, { x: 1, y: 1 })).toBeNull()
  })
})

describe('pinchFactor', () => {
  it('当前距离/起始距离，未钳位', () => {
    expect(pinchFactor(100, 150)).toBe(1.5)
    expect(pinchFactor(100, 50)).toBe(0.5)
  })

  it('钳进 [min, max]', () => {
    expect(pinchFactor(100, 1000)).toBe(4) // 上限
    expect(pinchFactor(100, 1)).toBe(0.25) // 下限
    expect(pinchFactor(100, 999, 1, 2)).toBe(2) // 自定义区间
  })

  it('起始距离非法/≤0 → 1（不缩放，防除零/NaN）', () => {
    expect(pinchFactor(0, 100)).toBe(1)
    expect(pinchFactor(-5, 100)).toBe(1)
    expect(pinchFactor(NaN, 100)).toBe(1)
    expect(pinchFactor(100, NaN)).toBe(1)
    expect(pinchFactor(100, 0)).toBe(1)
  })
})

describe('pixelDeltaToBars', () => {
  it('像素位移 → bar 数（除以 barW）', () => {
    expect(pixelDeltaToBars(44, 22)).toBe(2)
    expect(pixelDeltaToBars(-22, 22)).toBe(-1)
  })

  it('barW 非法 → 0', () => {
    expect(pixelDeltaToBars(44, 0)).toBe(0)
    expect(pixelDeltaToBars(44, -1)).toBe(0)
    expect(pixelDeltaToBars(NaN, 22)).toBe(0)
  })
})

describe('clampPan', () => {
  it('合法区间内原样返回（取整）', () => {
    expect(clampPan(2, 20)).toBe(2)
    expect(clampPan(2.6, 20)).toBe(3)
  })

  it('钳到 [0, totalBars - minVisible]（默认至少 4 根 bar 可见，对齐迁移前铁律）', () => {
    expect(clampPan(-5, 20)).toBe(0)
    expect(clampPan(99, 20)).toBe(16) // 20-4
    expect(clampPan(99, 20, 1)).toBe(19)
  })

  it('bar 数不足时 offset 恒 0', () => {
    expect(clampPan(3, 3)).toBe(0) // 3-4 < 0 → 0
    expect(clampPan(3, 0)).toBe(0)
  })
})
