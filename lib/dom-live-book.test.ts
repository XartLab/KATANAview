// dom-live-book.ts 覆盖：实盘态 A 股盘口显式逐档定价——买价降序/卖价升序/真实价位，
// 不做 mid ± tick 索引推导。真钱语境下的证据链正确性测试，务必精确。
import { describe, expect, it } from 'vitest'
import {
  buildLiveDomRows,
  isAShareSymbol,
  isStrictlyOrdered,
  livePriceKey,
  type LiveDomBook,
} from './dom-live-book'
import type { DepthLevel } from './sina-quote'

describe('isAShareSymbol', () => {
  it('matches .SS (沪)', () => {
    expect(isAShareSymbol('600519.SS')).toBe(true)
  })
  it('matches .SZ (深)', () => {
    expect(isAShareSymbol('300750.SZ')).toBe(true)
  })
  it('matches .BJ (北交所)', () => {
    expect(isAShareSymbol('830799.BJ')).toBe(true)
  })
  it('rejects non-A-share suffixes (crypto/us/hk fixture symbols)', () => {
    expect(isAShareSymbol('BTCUSDT')).toBe(false)
    expect(isAShareSymbol('AAPL')).toBe(false)
    expect(isAShareSymbol('0700.HK')).toBe(false)
  })
})

describe('isStrictlyOrdered', () => {
  it('accepts strictly descending bids (best-first)', () => {
    const bids: DepthLevel[] = [
      [1462.0, 10],
      [1461.5, 5],
      [1460.0, 20],
    ]
    expect(isStrictlyOrdered(bids, 'desc')).toBe(true)
  })
  it('accepts strictly ascending asks (best-first)', () => {
    const asks: DepthLevel[] = [
      [1462.5, 8],
      [1463.0, 12],
      [1465.0, 3],
    ]
    expect(isStrictlyOrdered(asks, 'asc')).toBe(true)
  })
  it('rejects non-monotonic bids (regression guard for the TDX parse bug this task routes around)', () => {
    const badBids: DepthLevel[] = [
      [1462.0, 10],
      [1463.0, 5], // out of order — would indicate the parse bug resurfaced
    ]
    expect(isStrictlyOrdered(badBids, 'desc')).toBe(false)
  })
  it('rejects equal-price ties as non-strict', () => {
    const ties: DepthLevel[] = [
      [1462.0, 10],
      [1462.0, 5],
    ]
    expect(isStrictlyOrdered(ties, 'desc')).toBe(false)
  })
  it('empty and single-level arrays are trivially ordered', () => {
    expect(isStrictlyOrdered([], 'desc')).toBe(true)
    expect(isStrictlyOrdered([[100, 1]], 'asc')).toBe(true)
  })
})

describe('buildLiveDomRows — explicit real-price rendering (sparse A-share book)', () => {
  // 茅台风格盘口：档位间隔不等（0.5 / 1.5 / 大跳），模拟真实稀疏带间隙，
  // 刻意不是等距 tick 网格——这正是索引定价会错位、显式定价必须正确处理的场景。
  const bids: DepthLevel[] = [
    [1462.0, 10], // 买一
    [1461.5, 22], // 买二（差 0.5）
    [1460.0, 5], // 买三（差 1.5，非等距）
    [1458.8, 31], // 买四
    [1450.0, 7], // 买五（大跳空）
  ]
  const asks: DepthLevel[] = [
    [1463.0, 8], // 卖一
    [1464.5, 15], // 卖二
    [1465.0, 3], // 卖三
    [1470.0, 40], // 卖四（大跳）
    [1471.2, 6], // 卖五
  ]

  it('every row price equals the real depth-level price (not mid ± tick*i)', () => {
    const book = buildLiveDomRows({ bids, asks })
    // 买档：price 与输入 bids 一一对应
    book.bidRows.forEach((row, i) => {
      expect(row.price).toBe(bids[i][0])
      expect(row.lots).toBe(bids[i][1])
    })
    // 卖档：price 与输入 asks 一一对应
    book.askRows.forEach((row, i) => {
      expect(row.price).toBe(asks[i][0])
      expect(row.lots).toBe(asks[i][1])
    })
  })

  it('bid rows are strictly descending by price (best/买一 first)', () => {
    const book = buildLiveDomRows({ bids, asks })
    const prices = book.bidRows.map((r) => r.price)
    expect(isStrictlyOrdered(prices.map((p) => [p, 0] as DepthLevel), 'desc')).toBe(true)
    expect(book.bidRows[0].isBest).toBe(true)
    expect(book.bidRows[0].price).toBe(1462.0)
  })

  it('ask rows are strictly ascending by price (best/卖一 first)', () => {
    const book = buildLiveDomRows({ bids, asks })
    const prices = book.askRows.map((r) => r.price)
    expect(isStrictlyOrdered(prices.map((p) => [p, 0] as DepthLevel), 'asc')).toBe(true)
    expect(book.askRows[0].isBest).toBe(true)
    expect(book.askRows[0].price).toBe(1463.0)
  })

  it('renders only actually-present levels — sparse book (3 bids, 2 asks) is not padded to 5', () => {
    const sparseBids: DepthLevel[] = [
      [100, 1],
      [99, 2],
      [98, 3],
    ]
    const sparseAsks: DepthLevel[] = [
      [101, 4],
      [103, 5],
    ]
    const book = buildLiveDomRows({ bids: sparseBids, asks: sparseAsks })
    expect(book.bidRows).toHaveLength(3)
    expect(book.askRows).toHaveLength(2)
  })

  it('caps at 5 rows per side when data source already provides 5 (no invented levels)', () => {
    const book = buildLiveDomRows({ bids, asks })
    expect(book.bidRows).toHaveLength(5)
    expect(book.askRows).toHaveLength(5)
  })

  it('bestBid/bestAsk/spread/mid derive from index-0 levels only', () => {
    const book = buildLiveDomRows({ bids, asks })
    expect(book.bestBid).toBe(1462.0)
    expect(book.bestAsk).toBe(1463.0)
    expect(book.spread).toBeCloseTo(1.0, 6)
    expect(book.mid).toBeCloseTo(1462.5, 6)
  })

  it('carries canonical L2 metadata and computes depth imbalance without a client timestamp', () => {
    const book = buildLiveDomRows({ bids, asks, timestamp: 1_700_000_000_123, provenance: 'test-real-l2' })
    expect(book.depthImbalancePct).toBeCloseTo((75 / 147) * 100, 8)
    expect(book.timestamp).toBe(1_700_000_000_123)
    expect(book.provenance).toBe('test-real-l2')
    expect(buildLiveDomRows({ bids, asks: [] }).depthImbalancePct).toBeNull()
  })

  it('handles empty bids (limit-down / no buyers) without throwing, bestBid null, mid falls back to bestAsk', () => {
    const book = buildLiveDomRows({ bids: [], asks })
    expect(book.bidRows).toHaveLength(0)
    expect(book.bestBid).toBeNull()
    expect(book.bestAsk).toBe(1463.0)
    expect(book.spread).toBeNull()
    expect(book.mid).toBe(1463.0)
  })

  it('handles empty asks (limit-up / no sellers) without throwing, bestAsk null, mid falls back to bestBid', () => {
    const book = buildLiveDomRows({ bids, asks: [] })
    expect(book.askRows).toHaveLength(0)
    expect(book.bestAsk).toBeNull()
    expect(book.bestBid).toBe(1462.0)
    expect(book.spread).toBeNull()
    expect(book.mid).toBe(1462.0)
  })

  it('handles both sides empty (halted/no-quote) — mid null, no throw', () => {
    const book: LiveDomBook = buildLiveDomRows({ bids: [], asks: [] })
    expect(book.bidRows).toHaveLength(0)
    expect(book.askRows).toHaveLength(0)
    expect(book.mid).toBeNull()
    expect(book.spread).toBeNull()
  })

  it('defends against out-of-order upstream data by re-sorting without altering prices', () => {
    // 即便上游违反 best-first 契约传入乱序，本函数仍需产出正确排序的行，且不篡改价格数值。
    const shuffledBids: DepthLevel[] = [
      [1460.0, 5],
      [1462.0, 10],
      [1461.5, 22],
    ]
    const book = buildLiveDomRows({ bids: shuffledBids, asks: [] })
    expect(book.bidRows.map((r) => r.price)).toEqual([1462.0, 1461.5, 1460.0])
  })
})

describe('livePriceKey', () => {
  it('formats to the given decimals, matching fixture path priceKey format', () => {
    expect(livePriceKey(1462.0, 2)).toBe('1462.00')
    expect(livePriceKey(1461.5, 2)).toBe('1461.50')
    expect(livePriceKey(11.85, 2)).toBe('11.85')
  })
})
