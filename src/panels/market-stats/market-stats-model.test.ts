// SPDX-License-Identifier: AGPL-3.0-only
import type { Trade } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market/sim'
import { describe, expect, it } from 'vite-plus/test'
import {
  SPARK_MS,
  SPARK_POINTS,
  addTrades,
  depthPoints,
  flowKnown,
  flowPoints,
  pruneCells,
  share,
  sparkRange,
  tradesPerSecond,
  type FlowCell,
} from './market-stats-model'

const NOW = Date.UTC(2026, 9, 8, 3, 0, 15)
/** 03:00:10 这一格还没走完，走完了的最后一格是 03:00:00 那一格。 */
const LAST = Date.UTC(2026, 9, 8, 3, 0, 0)
const trade = (id: string, time: number, side: Trade['side'], amount = 1, price = 100): Trade => ({
  id,
  time,
  price,
  amount,
  side,
})

describe('市场统计的模型', () => {
  it('小折线是最近 15 分钟走完了的 90 格，10 秒一格', () => {
    expect(sparkRange(NOW)).toEqual({ first: LAST - 89 * SPARK_MS, last: LAST })
  })

  it('逐笔记进各格：笔数、主动买卖成交额（数量 × 价格）；方向不明的只算笔数', () => {
    const cells = new Map<number, FlowCell>()
    addTrades(cells, [
      trade('a', LAST + 1, 'buy', 2),
      trade('b', LAST + 9_999, 'sell', 1, 110),
      trade('c', LAST + 5, 'unknown'),
      trade('d', LAST - 1, 'buy'),
    ])
    expect(cells.get(LAST)).toEqual({ count: 3, sided: 2, buy: 200, sell: 110 })
    expect(cells.get(LAST - SPARK_MS)).toEqual({ count: 1, sided: 1, buy: 100, sell: 0 })
    pruneCells(cells, LAST)
    expect([...cells.keys()]).toEqual([LAST])
  })

  it('15 分钟的点：没有成交的格是 0；没拉全的格（known 之前）是 null', () => {
    const cells = new Map<number, FlowCell>([[LAST, { count: 2, sided: 2, buy: 1, sell: 1 }]])
    const points = flowPoints(cells, NOW, LAST - SPARK_MS)
    expect(points).toHaveLength(SPARK_POINTS)
    expect(points.at(-1)).toEqual({ count: 2, sided: 2, buy: 1, sell: 1 })
    expect(points.at(-2)).toEqual({ count: 0, sided: 0, buy: 0, sell: 0 })
    expect(points.at(-3)).toBeNull()
  })

  it('一格的买卖算不算得出：没有成交算得出（是 0）；全是方向不明的算不出', () => {
    expect(flowKnown({ count: 0, sided: 0, buy: 0, sell: 0 })).toBe(true)
    expect(flowKnown({ count: 3, sided: 0, buy: 0, sell: 0 })).toBe(false)
    expect(flowKnown({ count: 3, sided: 1, buy: 5, sell: 0 })).toBe(true)
  })

  it('深度的第 i 点是第 i 格格末那一刻的订单簿，跟成交的同一格对齐', () => {
    const samples = new Map([
      [LAST + SPARK_MS, { bid: 1, ask: 2 }],
      [LAST, { bid: 3, ask: 4 }],
    ])
    const points = depthPoints(samples, NOW)
    expect(points.at(-1)).toEqual({ bid: 1, ask: 2 })
    expect(points.at(-2)).toEqual({ bid: 3, ask: 4 })
    expect(points.at(-3)).toBeNull()
  })

  it('TPS 是最近 10 秒的笔数 ÷ 10；比例条是一边占两边合计的几成', () => {
    expect(tradesPerSecond([NOW - 10_000, NOW - 9_999, NOW - 1, NOW], NOW)).toBe(0.3)
    expect(share(3, 1)).toBe(0.75)
    expect(share(0, 0)).toBeNull()
  })

  it('跟模拟市场对得上：15 分钟的逐笔记进 90 格，每格都有成交', async () => {
    const feed = createSimFeed({ now: () => NOW, every: () => () => {} })
    const { first } = sparkRange(NOW)
    const trades = await feed.getTrades!({
      symbol: 'SIM1USDT-PERP.SIM',
      start: first,
      end: NOW,
      limit: 200_000,
      signal: new AbortController().signal,
    })
    const cells = new Map<number, FlowCell>()
    addTrades(cells, trades)
    const points = flowPoints(cells, NOW, first)
    expect(points.every((cell) => cell !== null && cell.count > 0)).toBe(true)
    const perSecond = points.reduce((sum, cell) => sum + cell!.count, 0) / (SPARK_POINTS * 10)
    expect(perSecond).toBeGreaterThan(1)
  }, 30_000)
})
