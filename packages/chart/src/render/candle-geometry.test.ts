// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { candleRadius, candleShape, candleWidth, insetBody, wickWidth } from './candle-geometry'

describe('K 线几何（照 OpenMarket）', () => {
  it('实体宽 = 间距 × 70% − 1px，奇偶跟影线一致（影线正好居中、左右边落在整像素上）', () => {
    expect(candleWidth(10, 1)).toBe(7)
    expect(candleWidth(10, 1.75)).toBe(12)
    expect(candleWidth(4, 1)).toBe(3)
    expect(candleWidth(1, 1)).toBe(1)
    expect(candleWidth(2, 1.75)).toBe(2)
    expect(candleWidth(10, 2)).toBe(12)
    expect(candleWidth(10, 1, 0.6)).toBe(5)
  })

  it('影线 1 个 CSS 像素取整：175% 下 2 个物理像素（原先 1 个，太细）', () => {
    expect([1, 1.25, 1.5, 1.75, 2, 3].map(wickWidth)).toEqual([1, 1, 2, 2, 2, 3])
  })

  it('圆角：实体宽过 6 个 CSS 像素才有，为宽度的 10%，最多 6px，按设备像素给', () => {
    expect(candleRadius(10, 1)).toBe(0)
    expect(candleRadius(20, 1)).toBeCloseTo(1.3)
    expect(candleRadius(20, 1.75)).toBeCloseTo(1.3 * 1.75)
    expect(candleRadius(100, 2)).toBe(12)
  })

  it('实体上下边不取整、至少 1 个 CSS 像素高，圆角不超过半高；左右边落在整像素上', () => {
    const shape = candleShape(100, { open: 50.3, high: 20.6, low: 90.2, close: 60.8 }, 11, 1, 3, 1.75)
    expect(shape.body).toEqual({ x: 95, y: 50.3, width: 11, height: 60.8 - 50.3, radius: 3 })
    const doji = candleShape(100, { open: 50.3, high: 40, low: 60, close: 50.3 }, 11, 1, 3, 1.75)
    expect(doji.body.height).toBe(1.75)
    expect(doji.body.radius).toBe(0.875)
  })

  it('一字板（开高低收同价）：至少 3 个 CSS 像素高、整像素对齐、没有影线，宽度跟别的实体一样', () => {
    const flat = { open: 50.3, high: 50.3, low: 50.3, close: 50.3 }
    for (const dpr of [1, 1.75, 2, 3]) {
      const shape = candleShape(100, flat, 11, 1, 0, dpr, undefined, true)
      expect(shape.body.height, `dpr ${dpr}`).toBeGreaterThanOrEqual(3 * dpr)
      expect(Number.isInteger(shape.body.y), `dpr ${dpr} 上边整像素`).toBe(true)
      expect(Number.isInteger(shape.body.height)).toBe(true)
      expect(shape.body.width).toBe(11)
      expect(shape.wicks).toEqual([])
    }
    // 价位落在这几个像素的正中间：中心不偏出一整格。
    const shape = candleShape(100, flat, 11, 1, 0, 1, undefined, true)
    expect(Math.abs(shape.body.y + shape.body.height / 2 - 50.3)).toBeLessThanOrEqual(0.5)
    // 不开 flatBoard（加密等别的市场）：一字照老样子，1 个 CSS 像素高。
    expect(candleShape(100, flat, 11, 1, 0, 1).body.height).toBe(1)
    // 只有开收相同、高低不同的十字星不算一字：照旧 1 个 CSS 像素带影线。
    const doji = candleShape(100, { open: 50.3, high: 40, low: 60, close: 50.3 }, 11, 1, 0, 1)
    expect(doji.body.height).toBe(1)
    expect(doji.wicks.length).toBeGreaterThan(0)
  })

  it('影线对准实体中线，两端取整，伸进实体 1 个 CSS 像素', () => {
    const { wicks } = candleShape(100, { open: 50.3, high: 20.6, low: 90.2, close: 60.8 }, 11, 1, 0, 2)
    expect(wicks).toEqual([
      { x: 100, y: 21, width: 1, height: 52 - 21 },
      { x: 100, y: 59, width: 1, height: 90 - 59 },
    ])
  })

  it('影线是偶数像素时中线落在像素缝上，实体与影线的左右边都在整像素上', () => {
    const { body, wicks } = candleShape(100, { open: 50, high: 20, low: 90, close: 60 }, 12, 2, 0, 1.75)
    expect(body.x).toBe(94)
    expect(wicks[0].x).toBe(99)
    expect(wicks[0].width).toBe(2)
  })

  it('价格轴倒置（高价在下）时影线照样从实体伸向最高最低', () => {
    const { wicks } = candleShape(10, { open: 60, high: 90, low: 20, close: 50 }, 7, 1, 0, 1)
    expect(wicks.map((box) => [box.y, box.y + box.height])).toEqual([
      [20, 51],
      [59, 90],
    ])
  })

  it('往里缩：够大才缩，圆角跟着减', () => {
    const body = { x: 0, y: 0, width: 11, height: 20, radius: 3 }
    expect(insetBody(body, 1)).toEqual({ x: 1, y: 1, width: 9, height: 18, radius: 2 })
    expect(insetBody({ ...body, width: 3 }, 1)).toBeNull()
  })
})
