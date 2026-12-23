// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import { placeSigns, type SignBox, type SignGeometry, type TradeSign } from './trade-kline-layers'

// 买卖标记不压柱子（#3028 评审：r3 截图里 10-22 那笔的「买」被旁边那根挡了一半，「卖」贴着 10-23 的实体）。
// 照截图的样子造：柱距 8px、字 11px 宽于柱距，进场那根的低点比左右两根高，出场那根的高点比左边那根低。

const FONT = 11
const SPACING = 8
// 价 → y：100 像素一块钱，价越高 y 越小
const geo = (bars: SignGeometry['bars']): SignGeometry => ({
  bars,
  x: (index) => 20 + index * SPACING,
  y: (price) => (8 - price) * 100,
  barSpacing: SPACING,
  font: FONT,
})

/** 第 j 根占的矩形（整格宽，高点到低点）。 */
const barRect = (g: SignGeometry, j: number) => ({
  left: g.x(j) - SPACING / 2,
  right: g.x(j) + SPACING / 2,
  top: g.y(g.bars[j]!.high),
  bottom: g.y(g.bars[j]!.low),
})

/** 标记与每一根横向相交的柱子之间的竖直间隔（负数是压上了）。 */
function clearances(g: SignGeometry, box: SignBox) {
  return g.bars.flatMap((_, j) => {
    const bar = barRect(g, j)
    if (bar.right <= box.left || bar.left >= box.right) return []
    return [Math.max(box.top - bar.bottom, bar.top - box.bottom)]
  })
}

describe('买卖标记的位置', () => {
  const bars = [
    { high: 7.2, low: 6.9 },
    { high: 7.0, low: 6.62 },
    { high: 6.95, low: 6.7 }, // 进场：低点比左右两根高
    { high: 6.86, low: 6.6 }, // 出场：高点比左边那根低
    { high: 7.0, low: 6.64 },
  ]
  const g = geo(bars)
  const signs: (TradeSign & { width: number })[] = [
    { id: 'entry', index: 2, side: 'below', text: '买', tone: 'up', width: 11 },
    { id: 'exit', index: 3, side: 'above', text: '卖', tone: 'down', width: 11 },
  ]

  it('字和箭头不压任何柱子，离柱子至少一个字高', () => {
    for (const box of placeSigns(signs, g)) {
      const gaps = clearances(g, box)
      expect(gaps.length).toBeGreaterThan(0)
      expect(Math.min(...gaps)).toBeGreaterThanOrEqual(FONT)
    }
  })

  it('同一根上又买又卖：一个在下、一个在上，互不相交', () => {
    const both = placeSigns(
      [
        { ...signs[0]!, index: 2 },
        { ...signs[1]!, index: 2 },
      ],
      g,
    )
    const [buy, sell] = both as [SignBox, SignBox]
    expect(buy.top).toBeGreaterThan(sell.bottom)
    for (const box of both) expect(Math.min(...clearances(g, box))).toBeGreaterThanOrEqual(FONT)
  })
})
