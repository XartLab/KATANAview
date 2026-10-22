// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { swingPoints, visibleExtremes } from './maxima'
import type { Bar } from './types'

const bar = (index: number, close: number): Bar => ({
  time: index * 60_000,
  open: close,
  high: close + 1,
  low: close - 1,
  close,
  volume: 1,
})
/** 三角波：每 50 根一个来回，峰在 0、50、100…（126），谷在 25、75、125…（99）。 */
const triangle = (count: number) =>
  Array.from({ length: count }, (_, index) => bar(index, 100 + Math.abs((index % 50) - 25)))

describe('极值标注（照 OpenMarket）', () => {
  it('最高最低：只在给定范围里找，并列取先出现的', () => {
    const bars = [bar(0, 200), bar(1, 105), bar(2, 110), bar(3, 110), bar(4, 95), bar(5, 95), bar(6, 50)]
    expect(visibleExtremes(bars, 1, 5)).toEqual([
      { index: 2, price: 111, type: 'high', change: null },
      { index: 4, price: 94, type: 'low', change: null },
    ])
    expect(visibleExtremes(bars, 9, 12)).toEqual([])
  })

  it('波段：掐头去尾各 10% 后找前后 6 根里的高低点，高低交替，带相对上一点的涨跌幅', () => {
    const points = swingPoints(triangle(200), 0, 199)
    expect(points.map((point) => [point.index, point.type])).toEqual([
      [50, 'high'],
      [75, 'low'],
      [100, 'high'],
      [125, 'low'],
      [150, 'high'],
    ])
    expect(points[0].change).toBe(0)
    expect(points[1].change).toBeCloseTo((99 - 126) / 126)
    expect(points[2].change).toBeCloseTo((126 - 99) / 99)
  })

  it('波段：掐头去尾后不到 24 根就不标；平的一段不算高低点', () => {
    expect(swingPoints(triangle(200), 0, 28)).toEqual([])
    expect(
      swingPoints(
        Array.from({ length: 100 }, (_, index) => bar(index, 100)),
        0,
        99,
      ),
    ).toEqual([])
  })
})
