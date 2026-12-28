// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { bandGrouping, bandReach, bandSides, levelsOf } from './book-band'

const level = (price: number, amount: number) => ({ price, amount })

describe('统计面板的订单簿深度（中间价 ±2.5%）', () => {
  it('离中间价 ±2.5% 以内的买、卖挂单额（美元）；缺一边是 null', () => {
    // 买一 99、卖一 101，中间价 100：买 ≥ 97.5、卖 ≤ 102.5 算数。
    const sides = bandSides(
      [level(99, 2), level(98, 1), level(97, 50)],
      [level(101, 1), level(102.5, 2), level(103, 50)],
    )
    expect(sides).toEqual({ bid: 99 * 2 + 98, ask: 101 + 205 })
    expect(bandSides([], [level(101, 1)])).toBeNull()
    expect(levelsOf(new Map([[99, 2]]))).toEqual([level(99, 2)])
  })

  it('要历史时离中间价 2.5% 分成约 200 档，档宽是最小价位的整数倍', () => {
    expect(bandGrouping(60_000, 0.1)).toEqual({ group: 7.5, depth: 202 })
    expect(bandGrouping(0.5, 0.00001)).toEqual({ group: 0.00006, depth: 211 })
    expect(bandGrouping(null, 0.1)).toEqual({ group: 0.1, depth: 400 })
  })

  it('推来的档够不到 ±2.5% 时写实际够到多宽：两边取窄的；够得到就是 2.5%，缺一边是 0', () => {
    const book = (...prices: number[]) => new Map(prices.map((price) => [price, 1]))
    expect(bandReach(book(99.95, 99.5), book(100.05, 100.2))).toBeCloseTo(0.002, 6)
    expect(bandReach(book(99.95, 90), book(100.05, 110))).toBe(0.025)
    expect(bandReach(book(), book(100))).toBe(0)
  })
})
