import type { DepthUpdate } from '@katanaview/chart'
import { createSimFeed } from '@katanaview/market'
import { describe, expect, it } from 'vitest'
import {
  BUCKET_MS, SAMPLE_MS, WINDOW, bandGrouping, bandSides, bucketAverages, levelsOf, liquidityReadout, type Sample,
} from './liquidity-stats-model'

const NOW = Date.UTC(2026, 9, 8, 3, 10)
const LAST = Date.UTC(2026, 9, 8, 3)
const level = (price: number, amount: number) => ({ price, amount })

describe('流动性统计的模型', () => {
  it('离中间价 ±2.5% 以内的买、卖挂单额（美元）；缺一边是 null', () => {
    // 买一 99、卖一 101，中间价 100：买 ≥ 97.5、卖 ≤ 102.5 算数。
    const sides = bandSides([level(99, 2), level(98, 1), level(97, 50)], [level(101, 1), level(102.5, 2), level(103, 50)])
    expect(sides).toEqual({ bid: 99 * 2 + 98, ask: 101 + 205 })
    expect(bandSides([], [level(101, 1)])).toBeNull()
    expect(levelsOf(new Map([[99, 2]]))).toEqual([level(99, 2)])
  })

  it('要历史时离中间价 2.5% 分成约 200 档，档宽是最小价位的整数倍', () => {
    expect(bandGrouping(60_000, 0.1)).toEqual({ group: 7.5, depth: 202 })
    expect(bandGrouping(0.5, 0.00001)).toEqual({ group: 0.00006, depth: 211 })
    expect(bandGrouping(null, 0.1)).toEqual({ group: 0.1, depth: 400 })
  })

  it('每格是格内各分钟的平均；没有数的格是 null；最后一格平均到现在采到的', () => {
    const samples: Sample[] = [
      { time: LAST - BUCKET_MS, bid: 10, ask: 20 }, { time: LAST - BUCKET_MS + SAMPLE_MS, bid: 30, ask: 40 },
      { time: LAST, bid: 5, ask: 5 }, { time: LAST - 10 * BUCKET_MS, bid: 1, ask: 1 },
    ]
    const buckets = bucketAverages(samples, NOW, 3)
    expect(buckets).toEqual([
      { time: LAST - 2 * BUCKET_MS, bucket: null },
      { time: LAST - BUCKET_MS, bucket: { time: LAST - BUCKET_MS, bid: 20, ask: 30 } },
      { time: LAST, bucket: { time: LAST, bid: 5, ask: 5 } },
    ])
  })

  it('不指着图：现在的盘口，跟上一格的平均比；指着某一格：那一格，跟前一格比', () => {
    const samples: Sample[] = [{ time: LAST - BUCKET_MS, bid: 40, ask: 60 }, { time: LAST, bid: 50, ask: 100 }]
    const buckets = bucketAverages(samples, NOW, WINDOW + 1)
    const now = liquidityReadout(buckets, { bid: 60, ask: 60 }, null)!
    expect(now).toMatchObject({ time: null, total: 120, bid: 60, ask: 60 })
    expect(now.change).toBeCloseTo(20)
    expect(liquidityReadout(buckets, null, null)).toBeNull()
    expect(liquidityReadout(buckets, null, WINDOW - 1)).toEqual({ time: LAST, total: 150, change: 50, bid: 50, ask: 100 })
    // 前一格没有数：没得比；指着的格没有数：没有读数。
    expect(liquidityReadout(buckets, null, WINDOW - 2)?.change).toBeNull()
    expect(liquidityReadout(buckets, null, 0)).toBeNull()
  })

  it('跟模拟市场对得上：24 个半小时每分钟一本，每本都算得出两侧；实时这本跟同一刻的历史差不出档宽的误差', async () => {
    const symbol = 'SIM1USDT.P@sim'
    const feed = createSimFeed({ now: () => NOW, every: () => () => {} })
    const { group, depth } = bandGrouping(60_000, 0.1)
    const start = LAST - WINDOW * BUCKET_MS
    const begun = performance.now()
    const books = await feed.getDepthHistory!({ symbol, start, end: NOW, step: SAMPLE_MS, group, depth, signal: new AbortController().signal })
    const took = performance.now() - begun
    expect(books).toHaveLength(WINDOW * 30 + 11)
    expect(books.every((book) => bandSides(book.bids, book.asks) !== null)).toBe(true)
    // 留个底：开发机上约 2 秒（模拟盘口每本要算整本）。
    expect(took).toBeLessThan(15_000)
    let update: DepthUpdate | null = null
    feed.subscribeDepth!({ symbol }, (next) => { update = next })
    const live = bandSides(update!.bids, update!.asks)!
    const past = bandSides(books.at(-1)!.bids, books.at(-1)!.asks)!
    expect(Math.abs(past.bid / live.bid - 1)).toBeLessThan(0.002)
    expect(Math.abs(past.ask / live.ask - 1)).toBeLessThan(0.002)
  }, 30_000)
})
