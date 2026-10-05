import { describe, expect, it } from 'vitest'
import { candleRadius, candleShape, candleWidth, insetBody, wickWidth } from './candle'

describe('K 线几何（照 OpenMarket）', () => {
  it('实体宽 = 间距 × 70% − 1px；2 倍以下取奇数像素，正好 2 个像素取 2.25；2 倍以上不调', () => {
    expect(candleWidth(10, 1)).toBe(7)
    expect(candleWidth(10, 1.75)).toBe(11)
    expect(candleWidth(4, 1)).toBe(2.25)
    expect(candleWidth(1, 1)).toBe(1)
    expect(candleWidth(10, 2)).toBe(12)
    expect(candleWidth(10, 1, 0.6)).toBe(5)
  })

  it('影线：2 倍以下是 1 个物理像素，2 倍以上按倍数', () => {
    expect([1, 1.25, 1.5, 1.75, 2, 3].map(wickWidth)).toEqual([1, 1, 1, 1, 2, 3])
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

  it('影线 1 个像素宽、对准实体中线，两端取整，伸进实体 1 个 CSS 像素', () => {
    const { wicks } = candleShape(100, { open: 50.3, high: 20.6, low: 90.2, close: 60.8 }, 11, 1, 0, 2)
    expect(wicks).toEqual([
      { x: 100, y: 21, width: 1, height: 52 - 21 },
      { x: 100, y: 59, width: 1, height: 90 - 59 },
    ])
  })

  it('价格轴倒置（高价在下）时影线照样从实体伸向最高最低', () => {
    const { wicks } = candleShape(10, { open: 60, high: 90, low: 20, close: 50 }, 7, 1, 0, 1)
    expect(wicks.map((box) => [box.y, box.y + box.height])).toEqual([[20, 51], [59, 90]])
  })

  it('往里缩：够大才缩，圆角跟着减', () => {
    const body = { x: 0, y: 0, width: 11, height: 20, radius: 3 }
    expect(insetBody(body, 1)).toEqual({ x: 1, y: 1, width: 9, height: 18, radius: 2 })
    expect(insetBody({ ...body, width: 3 }, 1)).toBeNull()
  })
})
