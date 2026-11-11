// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vite-plus/test'
import {
  bandDepths,
  bidAskRatio,
  cumulative,
  depthCurve,
  depthWithin,
  hoverAt,
  midPrice,
  niceStep,
  sortedBook,
  type SortedBook,
} from './depth-chart-model'

// 手算的盘口：买 99.9×2、99.8×3、99.5×5（从高到低），卖 100.1×1、100.2×4、100.6×6；买一 99.9、卖一 100.1，中间价 100。
const BOOK: SortedBook = {
  bids: [
    { price: 99.9, amount: 2 },
    { price: 99.8, amount: 3 },
    { price: 99.5, amount: 5 },
  ],
  asks: [
    { price: 100.1, amount: 1 },
    { price: 100.2, amount: 4 },
    { price: 100.6, amount: 6 },
  ],
}

describe('深度曲线的模型', () => {
  it('sortedBook 把整本排好序，量为 0 的档不要', () => {
    const book = sortedBook(
      new Map([
        [99.5, 5],
        [99.9, 2],
        [99.8, 0],
      ]),
      new Map([
        [100.6, 6],
        [100.1, 1],
      ]),
    )
    expect(book.bids).toEqual([
      { price: 99.9, amount: 2 },
      { price: 99.5, amount: 5 },
    ])
    expect(book.asks.map((level) => level.price)).toEqual([100.1, 100.6])
  })

  it('中间价是买一卖一的均值；缺一边是 null', () => {
    expect(midPrice(BOOK)).toBeCloseTo(100)
    expect(midPrice({ bids: BOOK.bids, asks: [] })).toBeNull()
    expect(midPrice({ bids: [], asks: BOOK.asks })).toBeNull()
  })

  it('累计从最优价往外加，最多取 max 档', () => {
    expect(cumulative(BOOK.bids).map((point) => point.cum)).toEqual([2, 5, 10])
    expect(cumulative(BOOK.asks).map((point) => point.cum)).toEqual([1, 5, 11])
    expect(cumulative(BOOK.asks, 2).map((point) => point.cum)).toEqual([1, 5])
  })

  it('窗口对称：两边取到的最远一档里较近的那个距离，远的一边被截到窗口里', () => {
    const curve = depthCurve(BOOK)!
    // 买盘最远 99.5（离中间价 0.5），卖盘最远 100.6（0.6）：reach = 0.5。
    expect(curve.mid).toBeCloseTo(100)
    expect(curve.min).toBeCloseTo(99.5)
    expect(curve.max).toBeCloseTo(100.5)
    expect(curve.bids.map((point) => point.cum)).toEqual([2, 5, 10])
    expect(curve.asks.map((point) => point.cum)).toEqual([1, 5])
    // 纵轴上端：两边窗口里最大的累计（买 10）再留一成。
    expect(curve.top).toBeCloseTo(11)
  })

  it('空盘口、只有一边有挂单、买卖价倒挂：画不出来（null）', () => {
    expect(depthCurve({ bids: [], asks: [] })).toBeNull()
    expect(depthCurve({ bids: BOOK.bids, asks: [] })).toBeNull()
    expect(depthCurve({ bids: [{ price: 101, amount: 1 }], asks: [{ price: 100, amount: 1 }] })).toBeNull()
  })

  it('买卖各一档：窗口是半个价差，曲线仍然画得出来', () => {
    const curve = depthCurve({ bids: [{ price: 99, amount: 2 }], asks: [{ price: 101, amount: 3 }] })!
    expect(curve.min).toBeCloseTo(99)
    expect(curve.max).toBeCloseTo(101)
    expect(curve.top).toBeCloseTo(3.3)
  })

  it('bp 档位内的量：离中间价不超过 bp 的算，正好在边上的也算', () => {
    // 10 bp = 0.1：买 99.9 在边上（含），卖 100.1 在边上（含）。
    expect(depthWithin(BOOK.bids, 100, 10)).toBeCloseTo(2)
    expect(depthWithin(BOOK.asks, 100, 10)).toBeCloseTo(1)
    // 25 bp = 0.25：买到 99.8（5），卖到 100.2（5）。
    expect(depthWithin(BOOK.bids, 100, 25)).toBeCloseTo(5)
    expect(depthWithin(BOOK.asks, 100, 25)).toBeCloseTo(5)
  })

  it('买卖比：卖量是 0 时没有比值', () => {
    expect(bidAskRatio(6, 4)).toBeCloseTo(1.5)
    expect(bidAskRatio(6, 0)).toBeNull()
    expect(bandDepths(BOOK)).toEqual([
      { band: 10, bid: 2, ask: 1, ratio: 2 },
      { band: 25, bid: 5, ask: 5, ratio: 1 },
    ])
    expect(bandDepths({ bids: BOOK.bids, asks: [] })).toBeNull()
  })

  it('指针处的读数：左边是买盘累计到这个价，右边是卖盘累计到这个价，带距中间价的 bp', () => {
    expect(hoverAt(BOOK, 100, 99.8)).toMatchObject({ side: 'bid', cum: 5 })
    expect(hoverAt(BOOK, 100, 99.8).bp).toBeCloseTo(-20)
    expect(hoverAt(BOOK, 100, 100.2)).toMatchObject({ side: 'ask', cum: 5 })
    expect(hoverAt(BOOK, 100, 100.2).bp).toBeCloseTo(20)
    // 比最优价还近中间价的位置：还没有挂单。
    expect(hoverAt(BOOK, 100, 99.95).cum).toBe(0)
  })

  it('刻度间隔取 1、2、2.5、5 的十的幂倍', () => {
    expect(niceStep(10, 4)).toBe(2.5)
    expect(niceStep(100, 4)).toBe(25)
    expect(niceStep(9, 3)).toBe(5)
    expect(niceStep(0, 4)).toBe(1)
  })
})
