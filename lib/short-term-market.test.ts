import { describe, expect, it } from 'vitest'
import type { Quote } from './market-data'
import { buildBreadthBuckets, buildIndexStrip, buildMarketOverview, buildMarketScan } from './short-term-market'

const quotes: Quote[] = [
  { symbol: '600000.SS', name: '涨停', market: 'SSE', price: 110, prevClose: 100, open: 100, high: 110, low: 100, volume: 10, universe: 'cn' },
  { symbol: '000001.SZ', name: '上涨', market: 'SZSE', price: 103, prevClose: 100, open: 100, high: 103, low: 100, volume: 20, universe: 'cn' },
  { symbol: '000002.SZ', name: '下跌', market: 'SZSE', price: 97, prevClose: 100, open: 100, high: 100, low: 97, volume: 30, universe: 'cn' },
  { symbol: '600001.SS', name: '平盘', market: 'SSE', price: 100, prevClose: 100, open: 100, high: 100, low: 100, volume: 40, universe: 'cn' },
]

describe('short-term market contracts', () => {
  it('derives overview ratios from the same breadth counts', () => {
    expect(buildMarketOverview(quotes)).toMatchObject({ total: 4, advancers: 2, decliners: 1, unchanged: 1, limitUp: 1, limitDown: 0, limitUpRatio: 25, limitDownRatio: 0 })
  })

  it('assigns each quote to one breadth bucket', () => {
    const buckets = buildBreadthBuckets(quotes)
    expect(buckets.reduce((sum, bucket) => sum + bucket.count, 0)).toBe(quotes.length)
    expect(buckets.find((bucket) => bucket.label === '涨停')?.count).toBe(1)
    expect(buckets.find((bucket) => bucket.label === '平盘')?.count).toBe(1)
  })

  it('sorts scan rows by direction without fabricating rows', () => {
    expect(buildMarketScan(quotes, 'up').map((row) => row.name)).toEqual(['涨停', '上涨'])
    expect(buildMarketScan(quotes, 'down').map((row) => row.name)).toEqual(['下跌'])
  })

  it('keeps index order and preserves unavailable series as empty', () => {
    const indices = [
      { symbol: 'IDX-A', name: '指数A', price: 100, changePct: 1.2 },
      { symbol: 'IDX-B', name: '指数B', price: 200, changePct: -0.4 },
    ] as const
    const items = buildIndexStrip(indices, new Map([['IDX-A', [98, 100]]]))
    expect(items.map((item) => item.symbol)).toEqual(['IDX-A', 'IDX-B'])
    expect(items[0].series).toEqual([98, 100])
    expect(items[1].series).toEqual([])
  })
})
